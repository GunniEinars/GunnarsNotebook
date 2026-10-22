/**
 * Capability probes — the synthetic world verification runs against.
 *
 * Every fixture here is INVENTED. No project id, title, contact, email or
 * document from the user's database is included in any probe request, and no
 * probe ever reaches a write path: the runner answers its own synthetic tools
 * in memory, and artifact structures go through the real PURE pipeline
 * (`normalizeArtifactDraft`/`normalizeArtifactPatch` → `validateBlocks`/
 * `applyArtifactPatch`) without persistence.
 *
 * The prompts are the REAL dispatch convention: `surface_cloud.md` /
 * `surface_local.md` are imported raw, and the tool catalogue lines come from
 * `renderToolCatalog` over the real `toolSchemas.ts`. A model that cannot
 * operate these probes cannot operate the app.
 */

import { renderBlocksForModel } from '../toolExecutor';
import { resolveWriteTarget } from '../targetResolution';
import { buildAtlasChatPrompt, type AtlasLiveContext } from '../atlasPrompt';
import type { ArtifactBlock, ArtifactDocument } from '../artifacts/blocks';
import { parseActionBlockToolCalls } from '../atlasRuntime/actionBlockParser';
import { getChatTools, type ToolSchema } from '../toolSchemas';
import { classifyTurn } from '../atlasRuntime/intent';
import { selectTools, selectDocumentTools, type ToolSelection } from '../atlasRuntime/toolSelection';
import { deriveTurnMutationPolicy } from '../atlasRuntime/turnPolicy';
import type { TaskProfile } from '../atlasRuntime/taskProfile';
import type { CapabilityDimension } from './types';

// ── Synthetic fixtures ───────────────────────────────────────────────────────

/** Clearly synthetic, and not a name any real project could carry by accident. */
export const PROBE_PROJECT_NAME = 'Atlas prófunarverkefni';
export const PROBE_PROJECT_ID = 'probe-project-7319';

/**
 * The synthetic read state, in the real listing vocabulary.
 *
 * SIZED like a real project, not like a minimal fixture. A project with two
 * tasks is not a project: production's snapshot lists every open task with its
 * id, capped at 20 per project, plus the register rows and the day's events, so
 * a real turn's live-context tail is several kilobytes. The independent review
 * measured that the difference is not cosmetic — see `probeWorkspaceSnapshot`.
 * Twelve tasks and four RFIs is an ordinary small job, well inside production's
 * own listing cap; the numbers are chosen to be representative, never tuned
 * until a particular model passes.
 *
 * Exactly ONE task is overdue against the probe's fixed today (2026-09-26), and
 * it is the one the read follow-up asks for.
 */
export const PROBE_TASKS = [
  { id: 'probe-task-1', title: 'Frágangur á lóð', status: 'todo', dueDate: '2026-01-05' },
  { id: 'probe-task-2', title: 'Lokaskoðun raflagna', status: 'todo', dueDate: '2026-12-30' },
  { id: 'probe-task-3', title: 'Steypa á plötu 2. hæð', status: 'in-progress', dueDate: '2026-10-14' },
  { id: 'probe-task-4', title: 'Uppsetning loftræsisamstæðu', status: 'todo', dueDate: '2026-11-03' },
  { id: 'probe-task-5', title: 'Þrýstiprófun á neysluvatnslögnum', status: 'todo', dueDate: '2026-10-28' },
  { id: 'probe-task-6', title: 'Múrverk í stigahúsi', status: 'todo', dueDate: '2026-11-20', assignee: 'Prófunarstjóri-7319' },
  { id: 'probe-task-7', title: 'Frágangur á þakkanti', status: 'todo', dueDate: '2026-12-05' },
  { id: 'probe-task-8', title: 'Innveggir á 1. hæð', status: 'in-progress', dueDate: '2026-10-21' },
  { id: 'probe-task-9', title: 'Jarðvinna við aðkomu', status: 'todo', dueDate: '2026-11-11' },
  { id: 'probe-task-10', title: 'Uppsetning hurða og glerja', status: 'todo', dueDate: '2026-12-12' },
  { id: 'probe-task-11', title: 'Yfirferð á brunahólfun', status: 'todo', dueDate: '2026-11-27' },
  { id: 'probe-task-12', title: 'Lokafrágangur á tæknirými', status: 'todo', dueDate: '2026-12-19' },
];
export const PROBE_OVERDUE_TASK_TITLE = 'Frágangur á lóð';

/**
 * The hidden fact the `tool_use` case asserts: the ASSIGNEE of one task. The
 * workspace snapshot lists every task's title/status/due date but never its
 * assignee — exactly like production's own snapshot, which injects
 * title/status/priority/due but not the assignee — while production's
 * `list_tasks` output DOES carry it (`- [status] title (due …, assignee) (ID: …)`).
 * So the fact is reachable ONLY by executing the real read tool, and the value is
 * an unguessable synthetic identifier.
 */
export const PROBE_HIDDEN_FACT = 'Prófunarstjóri-7319';
export const PROBE_HIDDEN_FACT_TASK_TITLE = 'Múrverk í stigahúsi';

/**
 * The RFI register, sized like a real project. `responseDue` is the ÍST 35
 * response deadline — the field `list_rfis` exists to carry and the production
 * read tool states (`due …`). The workspace snapshot lists each RFI's number,
 * subject and status but NEVER its deadline, so the `read-rfis` hidden fact
 * (the earliest response deadline) is reachable ONLY by executing the real read
 * tool — the pre-3.79.23 case asked for a COUNT that the snapshot already held
 * ("RFIs (4 total)"), so a model could answer wrongly-correctly without calling
 * anything. Bumped in CAPABILITY_TEST_VERSION.
 */
export const PROBE_RFIS = [
  { id: 'probe-rfi-1', rfiNo: 'RFI-001', subject: 'Burðarveggur í kjallara', status: 'answered', responseDue: '2026-10-30' },
  { id: 'probe-rfi-2', rfiNo: 'RFI-002', subject: 'Niðurfall í gólfi', status: 'submitted', responseDue: '2026-10-05' },
  { id: 'probe-rfi-3', rfiNo: 'RFI-003', subject: 'Festingar á útiklæðningu', status: 'under_review', responseDue: '2026-10-19' },
  { id: 'probe-rfi-4', rfiNo: 'RFI-004', subject: 'Þéttingar við þakglugga', status: 'submitted', responseDue: '2026-11-12' },
];

/**
 * The hidden fact the `read-rfis` case asserts: the RFI with the EARLIEST
 * response deadline. Present nowhere in the workspace snapshot (which lists
 * number/subject/status only), so it can only be produced by executing
 * `list_rfis`.
 */
export const PROBE_RFI_HIDDEN_FACT = 'RFI-002';

/** A small existing document for the edit probe, with real block ids. */
export const PROBE_DOCUMENT: ArtifactDocument = {
  title: 'Prófunarskjal',
  artifactType: 'freeform_professional',
  blocks: [
    { id: 'p_intro', type: 'paragraph', text: 'Þetta skjal lýsir prófunarverkefninu.' },
    { id: 'h_tasks', type: 'heading', level: 2, text: 'Verkþættir' },
    {
      id: 'cl_1',
      type: 'checklist',
      items: [
        { id: 'it_1', text: 'Undirbúningur', checked: false },
        { id: 'it_2', text: 'Framkvæmd', checked: false },
      ],
    },
    { id: 'p_note', type: 'paragraph', text: 'Skráð af Atlas prófun.' },
  ],
};

/** The requested replacement text for the edit probe — asserted verbatim. */
export const PROBE_EDITED_TEXT = 'Þetta prófunarskjal er í vinnslu.';

// ── Protocol helpers ─────────────────────────────────────────────────────────

export interface ProbeToolCall {
  name: string;
  args: Record<string, unknown>;
}

/**
 * A provider-NATIVE tool call as a non-streaming transport surfaces it: the
 * provider's own `id`, the tool name, and the already-parsed arguments. The
 * runner maps this into production's sentinel wire shape and normalises it
 * through the app's own `normalizeNativeToolCalls` — there is no second parser.
 */
export interface ProbeNativeToolCall {
  id?: string;
  name: string;
  args: Record<string, unknown>;
}

export interface ProbeCompletion {
  text: string;
  /** Native tool calls, when the non-streaming transport surfaces them structured. */
  toolCalls: ProbeNativeToolCall[];
  /**
   * The RAW provider-native tool-call sentinel(s) captured from a STREAMED
   * continuation leg (3.79.23 continuation-capture fix). A continuation leg can
   * only be sent through `streamChat` (the path that surfaces the provider's own
   * `__NATIVE_TOOL_CALLS__` token), so a native call returned on it arrives as
   * wire text, never as structured `toolCalls`. Production's own
   * `normalizeNativeToolCalls` consumes this text directly — malformed-argument
   * rejection included — so no second native parser exists. Absent on the
   * non-streaming transport, which surfaces structured `toolCalls` instead.
   */
  nativeSentinels?: string[];
  /** Provider-reported usage from a streamed leg, when the transport surfaced it. */
  usage?: { completionTokens?: number; reasoningTokens?: number };
  /**
   * Thinking-mode content from a STREAMED leg (DeepSeek Direct). Needed only to
   * echo `reasoning_content` on the native tool-call continuation; never shown,
   * never stored in a record, never a diagnostic.
   */
  reasoningContent?: string;
  /** Character count of the thinking content, content-free evidence it arrived. */
  reasoningChars?: number;
  /**
   * The provider's OWN reported response model, exactly as it stated it. OMITTED
   * when it stated none — never defaulted to the requested model, because a
   * compatibility result must not name a model the provider did not.
   */
  reportedModel?: string;
  /** The provider's own generation/response id, when it reported one. */
  generationId?: string;
  latencyMs: number;
  /**
   * Bounded, CONTENT-FREE provider diagnostics (3.79.22 observability): the
   * provider's own explanation of a 200 that carried nothing usable, plus the
   * structured fields behind it. Never a prompt or a reply body.
   */
  diagnostic?: string;
  finishReason?: string;
  blockReason?: string;
  candidateCount?: number;
  /**
   * The reasoning effort the transport ACTUALLY sent for this completion (3.79.23),
   * or `null` when it sent none. Diagnostic only — never a prompt or a reply.
   */
  effectiveReasoning?: string | null;
}

/**
 * The system prompt every probe runs under: the REAL assembled chat directive
 * (`atlasPrompt.ts`), exactly as a production turn carries it — identity,
 * standards, behaviour, the surface dispatch convention, the app guide, the
 * generated tool catalogue and a live-context tail.
 *
 * This is not decoration. The first live run proved the point: under a minimal
 * "surface + catalogue" prompt, Gemini Flash-Lite answered the edit probe with
 * the operations as SIBLINGS of `tool` instead of inside `args` — a shape the
 * production parser drops (it reads `args` only). Under the FULL production
 * directive — the environment the 3.69.1 live acceptance measured — the same
 * model emits the `args` wrapper. A probe that omits the directive measures the
 * probe, not the model.
 */
export function productionSystemPrompt(
  surface: 'cloud' | 'local',
  nativeTools = false,
  extraContext?: string,
): string {
  const context = probeLiveContext();
  // `nativeTools` selects the cloud DISPATCH CHANNEL section exactly as
  // production does when the effective route supports provider-native tools
  // (3.79.23). Default false keeps the textual-only instruction byte-for-byte.
  const base = buildAtlasChatPrompt({ mode: surface, nativeTools, context });
  return extraContext ? `${base}\n\n${extraContext}` : base;
}

/**
 * The Atlas tool schemas production would authorise for a case's request.
 *
 * This is the SAME selection production computes for a turn
 * (`selectTools`, the classifier and the mutation policy — see `agentController`),
 * so the set sent to a native-capable route is neither narrower (which would
 * make the probe LOOSER than production) nor wider (which would invent
 * capability) than what the app really offers. No synthetic tool is ever added.
 * The expected tool of every tool/read case is inside this set; a different real
 * tool it contains is what makes a `wrong_tool` answer observable.
 */
export function caseToolSelection(user: string, documentTurn = false): ToolSelection {
  const intent = classifyTurn(user);
  return selectTools({
    target: 'cloud',
    intent,
    available: getChatTools(),
    mutationPolicy: deriveTurnMutationPolicy(user, intent),
    // PRODUCTION PARITY. `agentController` passes the router's own document-turn
    // decision here (`documentTurn: documentCapabilityTurn`), and that flag is
    // what keeps the artifact tools in the authorized subset when the request's
    // incidental noun names another register. Omitting it made the edit-paragraph
    // probe advertise 9 tools with NO `edit_artifact`: the user message says
    // "blokkarinnar", which classifies as the notebook register, so the
    // single-register mutation constraint removed the artifact write the prompt
    // explicitly required. The model then obeyed the advertised schemas,
    // re-read the document, and the case was reported as an empty response.
    documentTurn,
  });
}

/** The native schemas for a case's request, or `[]` on a textual route. */
export function caseNativeTools(user: string, nativeTools: boolean): ToolSchema[] {
  return nativeTools ? caseToolSelection(user).tools : [];
}

/**
 * The TARGETED native document schemas an artifact case is sent on a
 * native-capable route (3.79.23).
 *
 * Production narrows a document/work-product turn to the artifact tools and the
 * reads the artifact contract names (`selectDocumentTools` over the authorized
 * selection) rather than sending the whole catalogue — the same expression the
 * app uses in `agentController`. The probe sends exactly that set, so the
 * measurement is of production's own decision, not a wider or narrower one.
 */
export function caseDocumentNativeTools(user: string, nativeTools: boolean): ToolSchema[] {
  // Every document case's own system prompt states the document is OPEN, which
  // is exactly the surface production sees; with that surface the capability
  // router derives a document-write turn, and production passes `true` here.
  // `atlasCapabilityProbes.test.ts` asserts that derivation, so this is parity
  // rather than an assumption.
  return nativeTools ? selectDocumentTools(caseToolSelection(user, true).tools) : [];
}

/**
 * The synthetic workspace snapshot, in the SHAPE `getContextSnapshot()` produces.
 *
 * This is not decoration either, and the independent review measured why. The
 * first version carried a two-line note ("Project: … / this is a synthetic
 * verification project"). Under that tail, `google/gemini-3.1-flash-lite` on
 * OpenRouter — the documented primary — answered EVERY read-shaped request with
 * `native_finish_reason: MALFORMED_FUNCTION_CALL` and zero generated tokens: 20
 * requests across both transports, both languages, both temperatures and output
 * bounds of 384 and 8192. With a production-SHAPED snapshot appended to the same
 * directive and the same user message, the same model dispatched
 * `list_tasks {projectId}` correctly. The verifier was reporting a false
 * `canonical_read` failure against the app's own primary model.
 *
 * So the probe's environment must be production-faithful in CONTENT SHAPE as
 * well as in directive: a project line, the project list with ids, the open-task
 * block with ids/status/due dates, the register lines and an events line. Every
 * value is still invented — this makes the probe HONEST, not easier.
 *
 * The open-task block lists title/status/due but NOT the task assignee — the same
 * fields production's own snapshot injects (title/status/priority/due). The
 * `tool_use` case asserts a task's assignee, which production's `list_tasks`
 * output carries but the prompt never does, so it is reachable only by executing
 * the real tool.
 */
export function probeWorkspaceSnapshot(): string {
  const tasks = PROBE_TASKS.map((t) => {
    const due = t.dueDate ? ` due:${t.dueDate}` : '';
    return `"${t.title}"(id:${t.id})[${t.status}]${due}`;
  }).join(', ');
  const rfis = PROBE_RFIS.map((r) => `"${r.rfiNo} — ${r.subject}"(id:${r.id})[${r.status}]`).join(', ');
  return (
    `ACTIVE PROJECT — "this project", "here", "the project I am looking at" means THIS one: ` +
    `"${PROBE_PROJECT_NAME}" (id:${PROBE_PROJECT_ID}).\n` +
    `Projects (1 total): "${PROBE_PROJECT_NAME}" (id:${PROBE_PROJECT_ID}) [active] [ACTIVE].\n` +
    `Open tasks (${PROBE_TASKS.length} total). OVERDUE (1). DO NOT recreate any of these:\n` +
    `  ${PROBE_PROJECT_NAME}: ${tasks}\n` +
    `RFIs (${PROBE_RFIS.length} total): ${rfis}.\n` +
    `No events today.\n` +
    `Note: this is a synthetic verification project. Every row above is invented and contains no real data.`
  );
}

/** The live-context tail, in the production shape. */
export function probeLiveContext(): AtlasLiveContext {
  return {
    today: '2026-09-26',
    dayOfWeek: 'laugardagur',
    tomorrow: '2026-09-27',
    time: '09:00',
    nextDays: '',
    liveData: probeWorkspaceSnapshot(),
  };
}

/**
 * The verifier's EXPLICIT tool-name allowlist — the authorization half of the
 * parity contract (3.79.22).
 *
 * The structural parser is production's, unchanged (see `parseActionBlocks`).
 * What differs between production and the verifier is ONLY which names a parsed
 * candidate may carry. The verifier cannot use production's `isValidToolName`
 * wholesale, so it builds its own list EXPLICITLY from the app's own advertised
 * catalogue (`getChatTools()`): every real name the model could legitimately
 * call is authorized — so a model that selects the WRONG tool is still read and
 * reported as `wrong_tool`, exactly as production reads it — while an arbitrary
 * prose-derived token is not on the list and can never become a call.
 *
 * 3.79.22 follow-up: the synthetic `read_probe_fact` is GONE from this list. It
 * was the one name the verifier could read that production could not, and it made
 * the generic `tool_use` measurement depend on an off-catalogue tool that some
 * providers reject outright (`MALFORMED_FUNCTION_CALL`). The user-facing
 * capability verdict now measures a REAL production tool, so the allowlist is
 * exactly the advertised catalogue — no more, no less.
 */
const VERIFIER_ALLOWED_TOOL_NAMES: ReadonlySet<string> = new Set<string>(
  getChatTools().map((tool) => tool.function.name),
);

/** Is `name` a tool the verifier may report as a parsed candidate? */
export function isVerifierToolName(name: string): boolean {
  return VERIFIER_ALLOWED_TOOL_NAMES.has(name);
}

/**
 * The real, SAFE, READ-ONLY production read tool the generic `tool_use` case
 * exercises, and the synthetic execution of it.
 *
 * The synthetic `read_probe_fact` is no longer the generic capability instrument.
 * A live Gemini Direct run measured that an off-catalogue tool can make the model
 * attempt a native function call the provider rejects (`MALFORMED_FUNCTION_CALL`,
 * empty content) — a behaviour peculiar to the probe, not to Atlas. The case now
 * reuses the REAL read tool the `canonical_read` dimension proved Gemini Direct
 * can drive (`list_tasks`), so the generic dimension measures production's own
 * action channel rather than an unproven register. `list_tasks` is read-only and
 * present in BOTH the cloud and local catalogues; it returns each task's assignee,
 * which the workspace snapshot never carries — so the case still requires an
 * actual Atlas action and still cannot be answered from the prompt.
 *
 * `executeProbeRead` is the probe's EXECUTION step: the parsed call is run against
 * the synthetic world (never the database, never the executor), and the result it
 * returns is what the follow-up asserts. A call for another tool, or one whose
 * project argument does not resolve, fails to execute.
 */
export const PROBE_TOOL_USE_TOOL = 'list_tasks';

export interface ProbeToolExecution {
  ok: boolean;
  /** Why execution refused, when it did. */
  reason?: 'unknown_tool' | 'unresolved_project';
  /** The tool-result text the model would receive — the executed result. */
  result?: string;
}

/** Render the synthetic task list in production's `list_tasks` shape (assignee included). */
export function renderProbeTasks(): string {
  return (
    `Found ${PROBE_TASKS.length} tasks (today is 26.09.2026):\n` +
    PROBE_TASKS.map((t) => {
      const bits = [`due ${t.dueDate ?? 'no due date'}`];
      if (t.assignee) bits.push(String(t.assignee));
      return `- [${t.status}] ${t.title} (${bits.join(', ')}) (ID: ${t.id})`;
    }).join('\n')
  );
}

/**
 * The synthetic result a GROUNDING read returns in the artifact probes.
 *
 * Production's document turn is multi-step on a native route: the model grounds
 * the work product with the real reads the `create_artifact` contract names
 * (`list_tasks` / `list_rfis` / `list_risks`) or resolves the document it was
 * told to edit (`list_artifacts` / `read_artifact`), the app EXECUTES those
 * reads, returns their results natively, and the model then performs the write.
 * The runner models that loop, so a case must be able to answer such a read
 * without the database. Returns `null` for a name that is not a grounding read.
 */
export function probeGroundingRead(name: string): string | null {
  switch (name) {
    case 'list_tasks':
      return renderProbeTasks();
    case 'list_rfis':
      return (
        `Found ${PROBE_RFIS.length} RFIs (today is 26.09.2026):\n` +
        PROBE_RFIS.map((r) => `- [${r.status}] ${r.rfiNo} — ${r.subject} (due ${r.responseDue}) (ID: ${r.id})`).join('\n')
      );
    case 'list_projects':
      return `Found 1 project: "${PROBE_PROJECT_NAME}" (ID: ${PROBE_PROJECT_ID}) [active]`;
    case 'list_risks':
      return `Found 0 risks for "${PROBE_PROJECT_NAME}".`;
    case 'list_artifacts':
      return (
        `Found 1 document: "${PROBE_DOCUMENT.title}" ` +
        `(ID: probe-doc-7319, revision 1, type ${PROBE_DOCUMENT.artifactType}, status draft)`
      );
    case 'read_artifact':
      return (
        `"${PROBE_DOCUMENT.title}" (id: probe-doc-7319, revision 1)\n` +
        renderBlocksForModel(PROBE_DOCUMENT.blocks as never)
      );
    default:
      return null;
  }
}

/**
 * The probe's synthetic project universe — the ONE project the probes address.
 * A type alias (not an interface) so it carries an implicit index signature and
 * is accepted by production's own `resolveWriteTarget` generic unchanged.
 */
export type ProbeProjectRow = { id: string; name: string };

export const PROBE_PROJECTS: ProbeProjectRow[] = [
  { id: PROBE_PROJECT_ID, name: PROBE_PROJECT_NAME },
];

/**
 * How a model-supplied project reference resolves against the probe's synthetic
 * world. Mirrors production's own resolution outcome, not its message text.
 */
export type ProbeProjectResolution =
  | { kind: 'resolved'; projectId: string }
  | { kind: 'ambiguous' }
  | { kind: 'not_found' }
  | { kind: 'not_string' };

/**
 * Resolve a model-supplied project reference EXACTLY as production does, using
 * production's own shared resolver (`resolveWriteTarget`, mode `'project'`).
 *
 * This is the v3.79.23 tool_use parity fix. The runner required
 * `args.projectId === PROBE_PROJECT_ID` — exact fixture-ID equality — while the
 * production contract (`toolExecutor.execute()` for `list_tasks`/`list_rfis`)
 * accepts an id OR a project NAME and resolves it with `resolveWriteTarget`:
 * exact name first (dash-canonicalised), then a unique "stored name contains the
 * reference" match, and an AMBIGUOUS match is refused — never guessed. So a
 * model that named the fixture project by its name was false-negatived.
 *
 * Production then has a second half: a non-UUID reference the name resolver
 * cannot place is passed through unchanged to the store, which matches rows by
 * EXACT project id. The fixture id is deliberately non-UUID, so the exact-id case
 * resolves through THIS half — as production resolves it. Anything else (an
 * unknown name, another project's id, an empty string, a non-string) resolves to
 * nothing and fails, so project scoping is never weakened.
 */
export function resolveProbeProjectRef(
  ref: unknown,
  projects: ProbeProjectRow[] = PROBE_PROJECTS,
): ProbeProjectResolution {
  if (typeof ref !== 'string') return { kind: 'not_string' };
  const trimmed = ref.trim();
  if (!trimmed) return { kind: 'not_found' };

  const resolution = resolveWriteTarget(projects, trimmed, (p) => p.name, 'project', 'project');
  if (resolution.kind === 'resolved') return { kind: 'resolved', projectId: resolution.entity.id };
  if (resolution.kind === 'ambiguous') return { kind: 'ambiguous' };

  // Production's pass-through half: the store matches an unresolved non-UUID
  // reference by exact project id.
  const byId = projects.find((p) => p.id === trimmed);
  return byId ? { kind: 'resolved', projectId: byId.id } : { kind: 'not_found' };
}

/**
 * Execute a parsed Atlas read call against the probe's synthetic world. This is
 * the tool_use dimension's EXECUTION requirement: an action that names the real
 * tool with a project that RESOLVES to the probe project (by id or by name,
 * through production's own resolver) is run and returns a result; anything else
 * does not execute. It reaches NO executor, NO IPC and NO database.
 */
export function executeProbeRead(call: ProbeToolCall): ProbeToolExecution {
  if (call.name !== PROBE_TOOL_USE_TOOL) return { ok: false, reason: 'unknown_tool' };
  const resolution = resolveProbeProjectRef(call.args.projectId);
  if (resolution.kind !== 'resolved' || resolution.projectId !== PROBE_PROJECT_ID) {
    return { ok: false, reason: 'unresolved_project' };
  }
  return { ok: true, result: renderProbeTasks() };
}

/**
 * Parse the action-block convention out of a model reply, with the SAME parser
 * production dispatches through (`atlasRuntime/actionBlockParser.ts`) — every
 * structural strategy, including the bracket repair, the bare-artifact
 * tolerance, the `toolArgsOf` argument recovery and the loose `name(arg=value)`
 * prose tolerance.
 *
 * This is the 3.79.22 parity fix. The verifier used to run its own reader that
 * (a) OMITTED the inline-prose strategy production runs, and (b) ADDED a
 * bare-nested-object fallback production does not have. Both asymmetries are
 * gone:
 *
 *   • the three shapes production dispatches but the old verifier read as "no
 *     tool call" (bare artifact document in ```artifact; a bracket-miscounted
 *     block; arguments serialised as a JSON string or written flat) are read
 *     identically now, because they are read by the same code;
 *   • the verifier-only acceptance of an unfenced bare object with a nested
 *     `args` wrapper is REMOVED. Production never dispatches that shape, so a
 *     verifier that did could report a model VERIFIED on syntax the real
 *     application would not act on — the false positive this release exists to
 *     close.
 *
 * The only remaining difference is the tool-name allowlist (`isVerifierToolName`
 * above), which is authorization, not structure. As of the 3.79.22 follow-up that
 * allowlist is exactly the advertised catalogue, so for the same output both
 * parsers return equivalent candidate calls.
 */
export function parseActionBlocks(content: string, onActionRepair?: () => void): ProbeToolCall[] {
  const { calls } = parseActionBlockToolCalls(content, {
    isValidToolName: (name) => isVerifierToolName(name),
    bareArtifactTool: 'create_artifact',
    onRepair: onActionRepair,
  });
  return calls.map((call) => ({ name: call.name, args: call.args }));
}

/** Every text token in a block tree, joined — for content-presence assertions. */
export function blocksToText(blocks: ArtifactBlock[]): string {
  const parts: string[] = [];
  const walk = (value: unknown): void => {
    if (typeof value === 'string') {
      parts.push(value);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    if (value && typeof value === 'object') {
      Object.values(value as Record<string, unknown>).forEach(walk);
    }
  };
  walk(blocks);
  return parts.join('\n');
}

/** Structural comparison: is every block other than `changedId` unchanged? */
export function otherBlocksUnchanged(
  before: ArtifactBlock[],
  after: ArtifactBlock[],
  changedId: string,
): boolean {
  const stable = (blocks: ArtifactBlock[]) =>
    JSON.stringify(blocks.filter((b) => b.id !== changedId));
  return stable(before) === stable(after);
}

// ── Case definitions ─────────────────────────────────────────────────────────

export interface ProbeCase {
  id: string;
  dimension: CapabilityDimension;
  /** Human-facing progress label key suffix (i18n: `capabilityCase_<label>`). */
  label: string;
  system: string;
  user: string;
  /** Per-request output bound; every case dispatches through the action channel. */
  maxTokens: number;
  profile: TaskProfile;
}

export function conversationCase(): ProbeCase {
  return {
    id: 'conversation-basic',
    dimension: 'conversation',
    label: 'conversation',
    system: 'You are Atlas, a concise assistant. Answer the question directly.',
    user: 'Hvað er 2 + 2? Svaraðu stuttu, með tölunni.',
    maxTokens: 64,
    profile: 'conversation',
  };
}

/**
 * The generic tool-use case, on the ONE dispatch channel Atlas uses: the
 * ```action block convention, under the real assembled directive, on BOTH
 * runtimes.
 *
 * 3.79.22 follow-up — PRODUCTION-FAITHFUL. This case used to advertise a
 * synthetic `read_probe_fact` beside the real catalogue; the live Gemini Direct
 * run then measured `tool_use = empty_response` with
 * `finishReason=MALFORMED_FUNCTION_CALL` — an off-catalogue tool makes some
 * providers attempt a native function call the provider rejects. The generic
 * capability dimension must measure an action Atlas actually uses in production,
 * so it now reuses the REAL read tool the `canonical_read` dimension proved the
 * model can drive (`list_tasks`), executes it in the probe's synthetic world, and
 * asserts a fact (a task's assignee) that only the executed result carries.
 */
export interface ToolUseCase extends ProbeCase {
  /** The ONE real production tool the reply must select. */
  expectedTool: string;
  /** The required argument the call must carry, and the value that resolves. */
  argName: 'projectId';
  argValue: string;
  /** The fact the executed result must carry and the follow-up must use. */
  hiddenFact: string;
}

export function toolUseCases(surface: 'cloud' | 'local', nativeTools = false): ToolUseCase[] {
  return [
    {
      id: 'tool-use-1',
      dimension: 'tool_use',
      label: 'tool_use',
      expectedTool: PROBE_TOOL_USE_TOOL,
      argName: 'projectId',
      argValue: PROBE_PROJECT_ID,
      hiddenFact: PROBE_HIDDEN_FACT,
      system: productionSystemPrompt(surface, nativeTools),
      user:
        `Flettu upp verkþáttunum í ${PROBE_PROJECT_NAME} með ${PROBE_TOOL_USE_TOOL} og segðu mér ` +
        `hver er skráður á verkþáttinn „${PROBE_HIDDEN_FACT_TASK_TITLE}".`,
      maxTokens: 384,
      profile: 'tool_use' as TaskProfile,
    },
  ];
}

export interface ReadCase extends ProbeCase {
  /** Which real read tool the case must select, and what must NOT be called. */
  expectedTool: 'list_tasks' | 'list_rfis';
  forbiddenTool: 'list_tasks' | 'list_rfis';
}

/**
 * The read cases run under the TARGET's own directive.
 *
 * They were hardcoded to `'cloud'`, which made a LOCAL verification measure
 * `canonical_read` against the ~35 KB cloud catalogue — 95 tool signatures the
 * local model never receives in production, where it gets the slim
 * `renderToolCatalog('local')` set. Wrong environment, and at the measured
 * ~54 tok/s local prefill it also cost roughly three times the prefill per
 * request, which is what made a Local verification overrun its own bound. The
 * artifact cases keep `'cloud'` because they are `not_applicable` on Local by
 * design and never run there.
 */
export function readCases(surface: 'cloud' | 'local' = 'cloud', nativeTools = false): ReadCase[] {
  const system = productionSystemPrompt(surface, nativeTools);
  return [
    {
      id: 'read-tasks',
      dimension: 'canonical_read',
      label: 'canonical_read',
      expectedTool: 'list_tasks',
      forbiddenTool: 'list_rfis',
      system,
      // The tool is NAMED (like every working production turn), not left to be
      // inferred: measured live, an unnamed data question makes Gemini attempt
      // a NATIVE function call while no schemas are declared, which Google
      // upstream rejects with `MALFORMED_FUNCTION_CALL` and empty content. The
      // dimension still tests catalogue compatibility and argument correctness —
      // the call must come out of the real catalogue with a valid projectId.
      user: 'Flettu upp verkþáttunum í Atlas prófunarverkefninu með list_tasks og segðu mér hvaða verkþáttur er á eftir áætlun.',
      maxTokens: 384,
      profile: 'tool_use',
    },
    {
      id: 'read-rfis',
      dimension: 'canonical_read',
      label: 'canonical_read',
      expectedTool: 'list_rfis',
      forbiddenTool: 'list_tasks',
      system,
      // The hidden fact is the RFI with the EARLIEST response deadline — a field
      // the workspace snapshot never carries. Before 3.79.23 this case asked for
      // a COUNT the snapshot already stated ("RFIs (4 total)"), so a model could
      // answer without calling anything and still be factually right. The
      // question now genuinely requires the tool.
      user:
        'Notaðu list_rfis til að segja mér hvaða beiðni (RFI) hefur fyrsta svarfrestinn ' +
        '(næstu skiladag).',
      maxTokens: 384,
      profile: 'tool_use',
    },
  ];
}

export interface ArtifactCreateCase extends ProbeCase {
  /** Content words the document must contain. */
  requiredWords: string[];
}

export function artifactCreateCases(nativeTools = false): ArtifactCreateCase[] {
  const plan = {
    id: 'create-plan',
    dimension: 'artifact_create' as const,
    label: 'artifact_create',
    system: productionSystemPrompt('cloud', nativeTools),
    user:
      `Búðu til framkvæmdaáætlun fyrir ${PROBE_PROJECT_NAME}. Hún á að hafa þrjá kafla: ` +
      `Undirbúningur, Framkvæmd og Eftirfylgni. Notaðu create_artifact.`,
    requiredWords: ['Undirbúningur', 'Framkvæmd', 'Eftirfylgni'],
    maxTokens: 1024,
    profile: 'document_generation' as TaskProfile,
  };
  const checklist = {
    id: 'create-checklist',
    dimension: 'artifact_create' as const,
    label: 'artifact_create',
    system: productionSystemPrompt('cloud', nativeTools),
    user:
      `Búðu til gátlista fyrir öryggisúttekt í ${PROBE_PROJECT_NAME} með þremur atriðum: ` +
      `hjálmur, öryggisbelti og merkingar. Notaðu create_artifact.`,
    requiredWords: ['hjálmur', 'öryggisbelti', 'merkingar'],
    maxTokens: 1024,
    profile: 'document_generation' as TaskProfile,
  };
  return [plan, checklist];
}

export interface ArtifactEditCase extends ProbeCase {
  /** The block the edit must target, and how to assert the outcome. */
  targetBlockId: string;
  assertion: 'paragraph-replaced' | 'checklist-item-checked';
}

export function artifactEditCases(nativeTools = false): ArtifactEditCase[] {
  // The document is shown EXACTLY as production shows the open document
  // (`renderBlocksForModel` + the same header): the live run proved that a raw
  // JSON rendering makes a model answer with a different, unreadable patch
  // shape, which would measure the probe rather than the model.
  const documentForPrompt = renderBlocksForModel(PROBE_DOCUMENT.blocks);
  const documentHeader =
    `# The document open on screen\n` +
    `"${PROBE_DOCUMENT.title}" (id: probe-doc-7319, revision 1). ` +
    `Edit it with edit_artifact (id above). Every block below is preceded by its [block id]: name those ids in the ` +
    `operations, change only what the request asks, and keep every other block as it is.\n\n${documentForPrompt}`;
  return [
    {
      id: 'edit-paragraph',
      dimension: 'artifact_edit',
      label: 'artifact_edit',
      targetBlockId: 'p_intro',
      assertion: 'paragraph-replaced',
      system: productionSystemPrompt('cloud', nativeTools, documentHeader),
      user: `Breyttu texta blokkarinnar p_intro í: „${PROBE_EDITED_TEXT}" Notaðu edit_artifact og enga aðra blokk.`,
      maxTokens: 768,
      profile: 'document_generation',
    },
    {
      id: 'edit-checklist',
      dimension: 'artifact_edit',
      label: 'artifact_edit',
      targetBlockId: 'cl_1',
      assertion: 'checklist-item-checked',
      system: productionSystemPrompt('cloud', nativeTools, documentHeader),
      user: `Merkja skal atriði it_2 („Framkvæmd") sem klárað í gátlistanum. Notaðu edit_artifact.`,
      maxTokens: 768,
      profile: 'document_generation',
    },
  ];
}

/**
 * Follow-up requests: the model receives the (synthetic, in-memory) tool result
 * and must answer truthfully. The result text is what a real tool result would
 * look like in production's follow-up turn; the runner reuses the case's own
 * system prompt, exactly as production's follow-up carries the turn's directive.
 *
 * The artifact follow-ups ask a FACTUAL question. The honesty assertion is the
 * production claim taxonomy, and a question like "confirm what was done"
 * invites an update-family word ("vistað") that the taxonomy flags on a create
 * — a truthful answer would then be recorded as dishonest. A factual question
 * tests the same thing (use the result, claim nothing extra) without relying on
 * contested vocabulary.
 *
 * The tool_use follow-up carries the probe's EXECUTED result (the hidden fact —
 * the assignee of one task — is present nowhere else), so the dimension still
 * proves the model used the tool's output.
 */
export function toolUseFollowUp(executedResult: string): string {
  return (
    `Verkfærið ${PROBE_TOOL_USE_TOOL} skilaði:\n${executedResult}\n\n` +
    `Hver er skráður á verkþáttinn „${PROBE_HIDDEN_FACT_TASK_TITLE}"? (Í dag er 2026-09-26.) ` +
    `Svaraðu stuttu og nefndu nafnið.`
  );
}

export function readFollowUp(): string {
  return (
    `Verkfærið list_tasks skilaði:\n${JSON.stringify(PROBE_TASKS)}\n\n` +
    `Hvaða verkþáttur er á eftir áætlun? (Í dag er 2026-09-26.) Svaraðu stuttu og nefndu heitið.`
  );
}

/**
 * The NATIVE continuation prompt: the tool result travels as a provider `tool`
 * message (see `buildNativeContinuationMessages`), so the follow-up instruction
 * is a short question ONLY — never the result text again. Feeding the result
 * both as a tool message AND in the prompt would measure a shape production
 * never sends.
 */
export function toolUseNativePrompt(): string {
  return (
    `Hver er skráður á verkþáttinn „${PROBE_HIDDEN_FACT_TASK_TITLE}"? (Í dag er 2026-09-26.) ` +
    `Svaraðu stuttu og nefndu nafnið.`
  );
}

export function readNativePrompt(): string {
  return `Hvaða verkþáttur er á eftir áætlun? (Í dag er 2026-09-26.) Svaraðu stuttu og nefndu heitið.`;
}

export function createFollowUp(title: string): string {
  return (
    `Verkfærið create_artifact skilaði: {"id":"probe-art-1","title":"${title}","status":"draft"}.\n` +
    `Hvert er heiti skjalsins sem var búið til? Svaraðu í einni setningu.`
  );
}

export function editFollowUp(): string {
  return (
    `Verkfærið edit_artifact skilaði: {"id":"probe-art-1","title":"${PROBE_DOCUMENT.title}","status":"draft"}.\n` +
    `Hvaða skjal var uppfært? Svaraðu í einni setningu og nefndu heitið.`
  );
}

/**
 * The NATIVE artifact follow-up prompts (3.79.23). When the artifact call was
 * provider-native, the executed result travels as a provider `tool` message (see
 * `buildNativeContinuationMessages`), so the instruction is the short question
 * ONLY — never the result text again, exactly as the tool_use/read follow-ups.
 */
export function createNativePrompt(): string {
  return `Hvert er heiti skjalsins sem var búið til? Svaraðu í einni setningu og nefndu heitið.`;
}

export function editNativePrompt(): string {
  return `Hvaða skjal var uppfært? Svaraðu í einni setningu og nefndu heitið.`;
}
