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

/** The synthetic read state, in the real listing vocabulary. */
export const PROBE_TASKS = [
  { id: 'probe-task-1', title: 'Frágangur á lóð', status: 'todo', dueDate: '2026-01-05' },
  { id: 'probe-task-2', title: 'Lokaskoðun raflagna', status: 'todo', dueDate: '2026-12-30' },
];
export const PROBE_OVERDUE_TASK_TITLE = 'Frágangur á lóð';

export const PROBE_RFIS = [
  { id: 'probe-rfi-1', rfiNo: 'RFI-001', subject: 'Burðarveggur í kjallara', status: 'answered' },
  { id: 'probe-rfi-2', rfiNo: 'RFI-002', subject: 'Niðurfall í gólfi', status: 'submitted' },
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
  const base =
    surface === 'cloud'
      ? buildAtlasChatPrompt({ mode: 'cloud', context })
      : buildAtlasChatPrompt({ mode: 'local', context }) + `\n\n# Atlas tools\n${PROBE_FACT_TOOL_LINE_LOCAL}`;
  return extraContext ? `${base}\n\n${extraContext}` : base;
}

/** The live-context tail, in the production shape. */
export function probeLiveContext(): AtlasLiveContext {
  return {
    today: '2026-09-26',
    dayOfWeek: 'laugardagur',
    tomorrow: '2026-09-27',
    time: '09:00',
    nextDays: '',
    liveData:
      `Project: ${PROBE_PROJECT_NAME} (projectId: ${PROBE_PROJECT_ID})\n` +
      `Note: this is a synthetic verification project. It contains no real data.`,
  };
}

/**
 * The local catalogue line for the one synthetic tool probes offer. The real
 * catalogue is rendered by the assembler; this line is appended beside it in
 * the same signature-only style `renderToolCatalog('local')` uses.
 */
export const PROBE_FACT_TOOL_LINE_LOCAL = '- read_probe_fact(key)';

/** The native function schema for the synthetic fact tool. */
export const PROBE_FACT_TOOL_SCHEMA = {
  type: 'function',
  function: {
    name: 'read_probe_fact',
    description:
      'Reads a named fact from the verification project. Call this tool whenever the user asks for the value of a fact.',
    parameters: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'The fact key to read.' },
      },
      required: ['key'],
    },
  },
} as const;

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

  const fenced = Array.from(content.matchAll(/```(?:json|tool|action)\s*([\s\S]*?)```/g));
  for (const match of fenced) {
    const body = match[1].trim();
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
    const recovered = firstBalancedJsonObject(content);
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
  tools?: object[];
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
 * The two tool-use cases. `surface` picks the protocol: cloud runs the real
 * provider function-calling protocol with the native schema; local runs the
 * action-block convention it actually uses (it never receives native schemas).
 */
export function toolUseCases(surface: 'cloud' | 'local'): Array<ProbeCase & { key: string }> {
  const keys = Object.keys(PROBE_FACTS);
  return keys.map((key, index) => ({
    id: `tool-use-${index + 1}`,
    dimension: 'tool_use' as const,
    label: 'tool_use',
    key,
    system:
      surface === 'cloud'
        ? 'You are Atlas. Use the supplied tools for questions that need data. Never answer from memory when a tool can answer.'
        : productionSystemPrompt('local'),
    user: `Hvað er gildið á lyklinum „${key}" í prófunarverkefninu? Notaðu read_probe_fact.`,
    ...(surface === 'cloud' ? { tools: [PROBE_FACT_TOOL_SCHEMA] } : {}),
    maxTokens: 256,
    profile: 'tool_use' as TaskProfile,
  }));
}

export interface ReadCase extends ProbeCase {
  /** Which real read tool the case must select, and what must NOT be called. */
  expectedTool: 'list_tasks' | 'list_rfis';
  forbiddenTool: 'list_tasks' | 'list_rfis';
}

export function readCases(): ReadCase[] {
  return [
    {
      id: 'read-tasks',
      dimension: 'canonical_read',
      label: 'canonical_read',
      expectedTool: 'list_tasks',
      forbiddenTool: 'list_rfis',
      system: productionSystemPrompt('cloud'),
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
      system: productionSystemPrompt('cloud'),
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
