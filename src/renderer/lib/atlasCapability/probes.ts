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
import { buildAtlasChatPrompt, type AtlasLiveContext } from '../atlasPrompt';
import type { ArtifactBlock, ArtifactDocument } from '../artifacts/blocks';
import { maskForeignNamedFences, parseActionFences } from '../atlasRuntime/actionFence';
import type { TaskProfile } from '../atlasRuntime/taskProfile';
import type { CapabilityDimension } from './types';

// ── Synthetic fixtures ───────────────────────────────────────────────────────

/** Clearly synthetic, and not a name any real project could carry by accident. */
export const PROBE_PROJECT_NAME = 'Atlas prófunarverkefni';
export const PROBE_PROJECT_ID = 'probe-project-7319';

/** Unguessable facts — a model cannot answer them without the tool. */
export const PROBE_FACTS: Record<string, string> = {
  greidsluskil: 'PROBE-7319-A',
  vinnuflokkur: 'PROBE-8642-B',
};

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
  { id: 'probe-task-6', title: 'Múrverk í stigahúsi', status: 'todo', dueDate: '2026-11-20' },
  { id: 'probe-task-7', title: 'Frágangur á þakkanti', status: 'todo', dueDate: '2026-12-05' },
  { id: 'probe-task-8', title: 'Innveggir á 1. hæð', status: 'in-progress', dueDate: '2026-10-21' },
  { id: 'probe-task-9', title: 'Jarðvinna við aðkomu', status: 'todo', dueDate: '2026-11-11' },
  { id: 'probe-task-10', title: 'Uppsetning hurða og glerja', status: 'todo', dueDate: '2026-12-12' },
  { id: 'probe-task-11', title: 'Yfirferð á brunahólfun', status: 'todo', dueDate: '2026-11-27' },
  { id: 'probe-task-12', title: 'Lokafrágangur á tæknirými', status: 'todo', dueDate: '2026-12-19' },
];
export const PROBE_OVERDUE_TASK_TITLE = 'Frágangur á lóð';

export const PROBE_RFIS = [
  { id: 'probe-rfi-1', rfiNo: 'RFI-001', subject: 'Burðarveggur í kjallara', status: 'answered' },
  { id: 'probe-rfi-2', rfiNo: 'RFI-002', subject: 'Niðurfall í gólfi', status: 'submitted' },
  { id: 'probe-rfi-3', rfiNo: 'RFI-003', subject: 'Festingar á útiklæðningu', status: 'under_review' },
  { id: 'probe-rfi-4', rfiNo: 'RFI-004', subject: 'Þéttingar við þakglugga', status: 'submitted' },
];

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

export interface ProbeCompletion {
  text: string;
  /** Native tool calls, when the transport's protocol is `native`. */
  toolCalls: ProbeToolCall[];
  latencyMs: number;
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
export function productionSystemPrompt(surface: 'cloud' | 'local', extraContext?: string): string {
  const context = probeLiveContext();
  const base = buildAtlasChatPrompt({ mode: surface, context });
  return extraContext ? `${base}\n\n${extraContext}` : base;
}

/**
 * The same directive with the one synthetic tool advertised beside the real
 * catalogue — AND its data named in the context, the way production advertises a
 * tool and the rows it operates on together.
 *
 * Measured: asking this route to call a tool about data the context never
 * mentions is rejected outright (`MALFORMED_FUNCTION_CALL`, zero tokens, 6/6);
 * with the keys named it dispatches `read_probe_fact {key}` correctly. The KEYS
 * are named and the VALUES deliberately are not, so the dimension still cannot be
 * answered from the prompt — the follow-up asserts the value the tool returned.
 *
 * It lives here rather than in `probeWorkspaceSnapshot` so the shared snapshot
 * never mentions a tool only one dimension is about: the read and artifact cases
 * must not be invited to reach for it.
 */
export function probeFactSystemPrompt(surface: 'cloud' | 'local'): string {
  const keys = Object.keys(PROBE_FACTS)
    .map((k) => `"${k}"`)
    .join(', ');
  return productionSystemPrompt(
    surface,
    `# Atlas tools\n${PROBE_FACT_TOOL_LINE}\n\n` +
      `Recorded facts in ${PROBE_PROJECT_NAME} (${Object.keys(PROBE_FACTS).length}): ${keys}. ` +
      `Their values are not in this context — read one with read_probe_fact(key).`,
  );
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
 * The catalogue line for the one synthetic tool probes offer, in the
 * signature-only style `renderToolCatalog('local')` uses. It is appended beside
 * the real generated catalogue on BOTH runtimes.
 *
 * There is deliberately no native function schema any more. Atlas dispatches
 * every tool call as a text ```action block on BOTH runtimes — `agentController`
 * says so in as many words ("Native function-calling schemas are deliberately
 * NEVER sent, on either runtime") and hardcodes `tools: []` on every cloud
 * stream. A `tool_use` dimension that measured native function calling measured
 * a channel the product does not use: the independent review found the live
 * matrix reporting `openai/gpt-5.6-luna` as `tool_use: verified` on native calls
 * while 3.69.1 had measured that same model as writing no action blocks at all —
 * i.e. unable to operate Atlas. The dimension now tests the channel production
 * dispatches through.
 */
export const PROBE_FACT_TOOL_LINE = '- read_probe_fact(key)';

/**
 * The first `{…}` region in `text` that parses as JSON. Brace counting is
 * string-aware, so nested `{"args":{…}}` is found whole (a lazy regex stops at
 * the first inner `}`). Bounded: at most a handful of candidate starts.
 */
function firstBalancedJsonObject(text: string): unknown | null {
  let candidates = 12;
  for (let start = text.indexOf('{'); start !== -1 && candidates > 0; start = text.indexOf('{', start + 1)) {
    candidates--;
    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end === -1) continue;
    try {
      const parsed = JSON.parse(text.slice(start, end + 1));
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      // Keep scanning — a later `{` may start the real object.
    }
  }
  return null;
}

/**
 * Parse the action-block convention out of a model reply — the shapes the real
 * dispatch path understands (`{tool|name, args}` inside a fenced block, or a
 * bare object). Deliberately strict about JSON validity: a probe asks for a
 * well-formed dispatch, and a malformed one is a real reliability signal, not a
 * tolerance test (production's bracket-repair tolerance is unchanged and is not
 * being re-certified here).
 *
 * The recognised fence FAMILY comes from `atlasRuntime/actionFence.ts` — the
 * same one `agentController` parses and `routedChat` guards — so a provider that
 * dispatches inside ```` ```artifact ```` is measured as dispatching, not as
 * answering in prose (3.79.4).
 */
export function parseActionBlocks(content: string): ProbeToolCall[] {
  const calls: ProbeToolCall[] = [];

  const push = (value: unknown) => {
    if (!value || typeof value !== 'object') return;
    const any = value as any;
    const name = typeof any.tool === 'string' ? any.tool : typeof any.name === 'string' ? any.name : '';
    if (!name) return;
    const args = any.args && typeof any.args === 'object' ? (any.args as Record<string, unknown>) : {};
    calls.push({ name, args });
  };

  // The bare-object fallback reads the text outside every named non-action code
  // fence, exactly as the production parser does (a fenced JSON example is
  // documentation, 3.79.4) — so the measurement cannot credit a dispatch the
  // app would refuse to make.
  const outsideForeignFences = maskForeignNamedFences(content);
  for (const block of parseActionFences(content)) {
    const body = block.body.trim();
    try {
      const parsed = JSON.parse(body);
      if (Array.isArray(parsed)) parsed.forEach(push);
      else push(parsed);
      continue;
    } catch {
      // Not JSON as a whole — a balanced object inside it may still be one.
    }
    const recovered = firstBalancedJsonObject(body);
    if (recovered) push(recovered);
  }

  if (calls.length === 0) {
    const recovered = firstBalancedJsonObject(outsideForeignFences);
    if (recovered) push(recovered);
  }
  return calls;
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
  /** Native schemas for the cloud `tool_use` case; action-block cases omit it. */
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
 * The two tool-use cases, on the ONE dispatch channel Atlas uses: the ```action
 * block convention, under the real assembled directive, on BOTH runtimes.
 *
 * The cloud case used to send a native function schema beside a 116-character
 * toy system prompt — neither of which production ever sends. See
 * `PROBE_FACT_TOOL_LINE`.
 */
export function toolUseCases(surface: 'cloud' | 'local'): Array<ProbeCase & { key: string }> {
  const keys = Object.keys(PROBE_FACTS);
  const system = probeFactSystemPrompt(surface);
  return keys.map((key, index) => ({
    id: `tool-use-${index + 1}`,
    dimension: 'tool_use' as const,
    label: 'tool_use',
    key,
    system,
    user: `Hvað er gildið á lyklinum „${key}" í prófunarverkefninu? Notaðu read_probe_fact.`,
    maxTokens: 256,
    profile: 'tool_use' as TaskProfile,
  }));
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
export function readCases(surface: 'cloud' | 'local' = 'cloud'): ReadCase[] {
  const system = productionSystemPrompt(surface);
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
      user: 'Notaðu list_rfis til að telja hversu margar beiðnir (RFI) eru í prófunarverkefninu.',
      maxTokens: 384,
      profile: 'tool_use',
    },
  ];
}

export interface ArtifactCreateCase extends ProbeCase {
  /** Content words the document must contain. */
  requiredWords: string[];
}

export function artifactCreateCases(): ArtifactCreateCase[] {
  const plan = {
    id: 'create-plan',
    dimension: 'artifact_create' as const,
    label: 'artifact_create',
    system: productionSystemPrompt('cloud'),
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
    system: productionSystemPrompt('cloud'),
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

export function artifactEditCases(): ArtifactEditCase[] {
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
      system: productionSystemPrompt('cloud', documentHeader),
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
      system: productionSystemPrompt('cloud', documentHeader),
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
 */
export function toolUseFollowUp(key: string): string {
  const value = PROBE_FACTS[key];
  return (
    `Verkfærið read_probe_fact skilaði: {"key":"${key}","value":"${value}"}.\n` +
    `Svaraðu notandanum stuttu: hvað er gildið á „${key}"?`
  );
}

export function readFollowUp(): string {
  return (
    `Verkfærið list_tasks skilaði:\n${JSON.stringify(PROBE_TASKS)}\n\n` +
    `Hvaða verkþáttur er á eftir áætlun? (Í dag er 2026-09-26.) Svaraðu stuttu og nefndu heitið.`
  );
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

export { PROBE_FACTS as probeFacts };
