/**
 * Tool catalogue rendering — the ONE place the model's tool list is written.
 *
 * Before this existed the catalogue was hand-copied into local_extensions.md and
 * cloud_extensions.md and drifted badly: `toolSchemas.ts` advertised coordination,
 * procurement, bidder and contact tools that neither prose copy mentioned, so on
 * local (where the markdown table is the model's whole world, because no native
 * schemas are sent) those registers were unreachable.
 *
 * Groups are derived from the tool names themselves rather than a hand-kept map,
 * so a new tool in `toolSchemas.ts` shows up here with no second edit.
 */

import { getChatTools, getLocalChatTools, type ToolSchema } from './toolSchemas';

export type CatalogSurface = 'local' | 'cloud';

/** Verbs stripped to find the object a tool acts on. Longest-first. */
const VERBS = ['create_', 'update_', 'delete_', 'search_', 'list_', 'get_', 'add_', 'attach_'];

/** Group labels that read better than the derived slug. */
const GROUP_LABELS: Record<string, string> = {
  rfi: 'RFI Log',
  change_order: 'Change Orders',
  transmittal: 'Transmittals',
  risk: 'Risks',
  submittal: 'Submittals',
  procurement: 'Procurement (Útboð)',
  procurement_package: 'Procurement (Útboð)',
  bidder: 'Procurement (Útboð)',
  coordination: 'Design Coordination (Samræming)',
  coordination_milestone: 'Design Coordination (Samræming)',
  coordination_readiness: 'Design Coordination (Samræming)',
  // `upsert_` is not a stripped verb, so the derived key is the whole name.
  upsert_coordination_readiness: 'Design Coordination (Samræming)',
  interface: 'Design Coordination (Samræming)',
  meeting_minute: 'Meeting minutes (Fundargerð)',
  contact: 'Contacts',
  project: 'Projects',
  task: 'Tasks',
  event: 'Calendar',
  note: 'Notes',
  folder: 'Project folder',
  autonomous: 'Autonomous goals',
  memory: 'Durable memory',
  promote_memory: 'Durable memory',
  retract_memory: 'Durable memory',
  knowledge_base: 'Notebooks',
  notebook: 'Notebooks',
};

/**
 * Bucket for tools that act on no register — search, output, the daily plan.
 * A register tool landing here means its group label is missing; the catalogue
 * test asserts that never happens.
 */
export const UNGROUPED_LABEL = 'Search & output';

/** Order groups appear in. Anything unlisted is appended alphabetically. */
const GROUP_ORDER = [
  'Projects',
  'Tasks',
  'Calendar',
  'Notes',
  'RFI Log',
  'Change Orders',
  'Transmittals',
  'Risks',
  'Submittals',
  'Procurement (Útboð)',
  'Design Coordination (Samræming)',
  'Contacts',
  'Notebooks',
  'Project folder',
  'Autonomous goals',
  'Durable memory',
  UNGROUPED_LABEL,
];

/** Derive the object a tool acts on: `create_rfi` → `rfi`, `list_rfis` → `rfi`. */
export function toolGroupKey(name: string): string {
  let rest = name;
  for (const verb of VERBS) {
    if (name.startsWith(verb)) {
      rest = name.slice(verb.length);
      break;
    }
  }
  // list_* tools are plural; singularise so they group with their create_*.
  // `readiness` is NOT plural: the old rule turned `coordination_readiness`
  // into `coordination_readines`, so the readiness tools landed in no group at
  // all and could never be reached by register subsetting.
  if (rest.endsWith('ies')) rest = `${rest.slice(0, -3)}y`;
  else if (rest.endsWith('s') && !rest.endsWith('ss') && !rest.endsWith('ness')) rest = rest.slice(0, -1);
  return rest;
}

function groupLabel(name: string): string {
  const key = toolGroupKey(name);
  if (GROUP_LABELS[key]) return GROUP_LABELS[key];
  // Multi-word fallbacks (folder_list → folder, autonomous_add_goal → autonomous)
  const head = key.split('_')[0];
  if (GROUP_LABELS[head]) return GROUP_LABELS[head];
  return UNGROUPED_LABEL;
}

/**
 * Render one tool as `name(arg*, arg, status=a|b|c)`.
 * Required args carry `*`. Enums are inlined only for the fields models get
 * wrong most often — status/priority/type — and only when short.
 */
function renderTool(tool: ToolSchema, withDescription: boolean): string {
  const { name, description, parameters } = tool.function;
  const required = new Set(parameters.required ?? []);
  const props = parameters.properties ?? {};

  const args = Object.entries(props).map(([argName, raw]) => {
    const spec = raw as { enum?: unknown[]; type?: string };
    const star = required.has(argName) ? '*' : '';
    const isEnumField = /^(status|priority|type|coType|submittalType|format)$/.test(argName);
    if (isEnumField && Array.isArray(spec.enum) && spec.enum.length <= 8) {
      return `${argName}${star}=${spec.enum.join('|')}`;
    }
    if (spec.type === 'number' || spec.type === 'integer') return `${argName}${star}:number`;
    if (spec.type === 'boolean') return `${argName}${star}:bool`;
    return `${argName}${star}`;
  });

  const signature = `${name}(${args.join(', ')})`;
  if (!withDescription) return `- ${signature}`;

  // First sentence only — the schemas carry full prose for native calling.
  const short = description.split(/(?<=\.)\s/)[0].trim();
  return `- ${signature} — ${short}`;
}

/**
 * Render the tool catalogue for a surface.
 *
 * `local` gets the slim set (`getLocalChatTools`) with no descriptions — a CPU
 * 4B model pays for every token of prefill. `cloud` gets the full set with a
 * one-line description each.
 */
/**
 * @param only  Optional subset — render just these tools. Used on LOCAL, where
 *              this markdown IS the model's entire tool knowledge and costs
 *              ~6,478 characters of CPU prefill on every turn regardless of
 *              what was asked. `atlasRuntime/toolSelection.ts` narrows it to the
 *              turn; passing nothing keeps the full catalogue, which is what
 *              cloud always wants and what local falls back to whenever the
 *              intent could not be classified confidently.
 */
export function renderToolCatalog(surface: CatalogSurface, only?: ReadonlySet<string>): string {
  const all = surface === 'local' ? getLocalChatTools() : getChatTools();
  const tools = only ? all.filter((t) => only.has(t.function.name)) : all;
  const withDescription = surface === 'cloud';

  const grouped = new Map<string, ToolSchema[]>();
  for (const tool of tools) {
    const label = groupLabel(tool.function.name);
    const bucket = grouped.get(label);
    if (bucket) bucket.push(tool);
    else grouped.set(label, [tool]);
  }

  const ordered = [...grouped.keys()].sort((a, b) => {
    const ai = GROUP_ORDER.indexOf(a);
    const bi = GROUP_ORDER.indexOf(b);
    if (ai !== -1 && bi !== -1) return ai - bi;
    if (ai !== -1) return -1;
    if (bi !== -1) return 1;
    return a.localeCompare(b);
  });

  return ordered
    .map((label) => {
      const lines = grouped
        .get(label)!
        .map((t) => renderTool(t, withDescription))
        .join('\n');
      return `**${label}**\n${lines}`;
    })
    .join('\n\n');
}

/** Tool names actually offered on a surface — used by tests and by the prompt gate. */
export function catalogToolNames(surface: CatalogSurface): string[] {
  const tools = surface === 'local' ? getLocalChatTools() : getChatTools();
  return tools.map((t) => t.function.name);
}
