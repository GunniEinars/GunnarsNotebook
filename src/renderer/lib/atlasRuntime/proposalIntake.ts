/**
 * Provider-independent STRUCTURED TASK-PLAN INTAKE (2026-11-07).
 *
 * Measured live on DeepSeek Direct: the follow-up offered ONLY the
 * `propose_canonical_records` schema, stated the obligation, forced
 * `tool_choice: 'required'`, and the provider still answered a plan request with
 * prose. Tool-choice compliance is therefore a provider behaviour, not an
 * application guarantee.
 *
 * This module is the second, provider-independent way to receive the SAME plan.
 * It is a bounded parser and normalizer, not a second proposal system:
 *
 *   model reply ──► (native tool call) ───────────────┐
 *              └──► one fenced `atlas-plan-json` ─────┤
 *                                                     ▼
 *                              the ONE propose_canonical_records handler
 *                              (the ONE proposal store, review card, approval,
 *                               batch apply, idempotency and authority)
 *
 * What it deliberately refuses:
 *   • any plan that is not the ENTIRE reply (no scanning ordinary prose);
 *   • more than one block, or a block containing another fence;
 *   • a register other than the one the application already decided;
 *   • an unknown field, an arbitrary tool/command name, a project id or an id;
 *   • the TEMPLATE example echoed back with its `<placeholders>` intact;
 *   • an empty plan, an invalid date shape, or a conflicting owner alias.
 *
 * Nothing here writes, authorises or applies anything. The parsed args go
 * through `toolExecutor`'s existing `propose_canonical_records` case, so the user
 * still reviews and approves the plan in a later turn.
 */

export const PROPOSAL_PLAN_FENCE = 'atlas-plan-json';

const MAX_ITEMS = 20;
const MAX_TITLE = 200;
const MAX_DESCRIPTION = 4000;

/** The only item fields this intake accepts, per register. Tasks first. */
const ITEM_FIELDS: Record<string, ReadonlySet<string>> = {
  task: new Set([
    'title',
    'description',
    'assignee',
    'owner',
    'dueDate',
    'startDate',
    'priority',
    'status',
    'estimatedHours',
    'dependsOn',
    'dependencies',
  ]),
};

const TOP_FIELDS = new Set(['register', 'objective', 'items']);

export type StructuredPlanCode =
  | 'accepted'
  | 'no_plan'
  | 'ambiguous_plan'
  | 'invalid_json'
  | 'invalid_shape'
  | 'register_mismatch'
  | 'unsupported_field'
  | 'placeholder_content'
  | 'empty_plan';

export interface StructuredPlanArgs {
  register: string;
  objective?: string;
  items: Array<Record<string, unknown>>;
}

export interface StructuredPlanResult {
  ok: boolean;
  code: StructuredPlanCode;
  /** Safe to show and log: a reason, never the model's document text. */
  reason: string;
  args?: StructuredPlanArgs;
}

function refused(code: StructuredPlanCode, reason: string): StructuredPlanResult {
  return { ok: false, code, reason };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPlaceholder(value: string): boolean {
  return /<[^>]*>/.test(value) || /\bYYYY-MM-DD\b/.test(value);
}

function readStringArray(value: unknown, field: string): { values: string[] } | { error: string } {
  const raw = Array.isArray(value) ? value : [value];
  const values: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') return { error: `${field} must contain only text values` };
    const text = entry.trim();
    if (!text) return { error: `${field} contains an empty value` };
    if (isPlaceholder(text)) return { error: `${field} contains a placeholder, not a real id` };
    if (!values.includes(text)) values.push(text);
  }
  return { values };
}

function readDependsOn(value: unknown): { values: Array<string | number> } | { error: string } {
  const raw = Array.isArray(value) ? value : [value];
  const values: Array<string | number> = [];
  for (const entry of raw) {
    if (typeof entry === 'number' && Number.isSafeInteger(entry) && entry > 0) {
      if (!values.includes(entry)) values.push(entry);
      continue;
    }
    if (typeof entry === 'string') {
      const text = entry.trim();
      if (!text) return { error: 'dependsOn contains an empty value' };
      if (isPlaceholder(text)) return { error: 'dependsOn contains a placeholder' };
      if (!values.includes(text)) values.push(text);
      continue;
    }
    return { error: 'dependsOn must be item numbers or task titles' };
  }
  return { values };
}

/**
 * The exact contract appended to the proposal follow-up. It is app-authored and
 * states the fence, the schema, and the refusal to invent facts. The example is
 * intentionally made of `<placeholders>` — the parser refuses them, so an echoed
 * template can never become three empty tasks.
 */
export function proposalStructuredIntakeInstruction(
  register: string,
  options: { corrective?: boolean } = {}
): string {
  const corrective = options.corrective === true;
  const lead = corrective
    ? '\n\nTHE PREVIOUS REPLY WAS NOT A VALID PLAN and was NOT accepted. Reply ONCE more.'
    : '';
  return (
    `${lead}\n\n` +
    'If you cannot emit the tool call, return the SAME plan as ONE explicitly delimited block and NOTHING else ' +
    '(no greeting, no explanation, no Markdown outside the block):\n\n' +
    '```' +
    PROPOSAL_PLAN_FENCE +
    '\n' +
    `{"register":"${register}","objective":"<one short sentence>","items":[` +
    '{"title":"<exact title from the evidence>","description":"<what the task covers>",' +
    '"assignee":"<owner only if the evidence names one>","dueDate":"YYYY-MM-DD",' +
    '"priority":"medium","dependsOn":[1]}]}\n' +
    '```\n' +
    'Rules: exactly ONE block; valid JSON; `register` must be exactly "' +
    register +
    '"; every title and owner must come from the evidence or request; omit a field you do not know ' +
    'instead of inventing it. `dependsOn` names ANOTHER ITEM in this plan by its 1-based number or exact title, ' +
    'and only when the evidence says that task must wait for it. `dependencies` may name an EXISTING task id ' +
    'you were shown; never invent an id. Do not add tool names, commands, ids, project ids or any other field. ' +
    'A sequence of task numbers is NOT a dependency.'
  );
}

/**
 * Parse ONE fenced plan from the model's reply.
 *
 * The block must be the WHOLE trimmed reply. That single rule is what keeps this
 * from becoming permissive JSON extraction: prose, a quoted document, a fenced
 * Markdown example and a chatty preamble are all refused.
 */
export function parseStructuredProposal(
  content: string,
  expectedRegister: string
): StructuredPlanResult {
  const trimmed = String(content ?? '').trim();
  if (!trimmed) return refused('no_plan', 'the reply was empty');

  const open = '```' + PROPOSAL_PLAN_FENCE;
  if (!trimmed.toLowerCase().startsWith(open.toLowerCase())) {
    return refused('no_plan', 'the reply was not an explicitly delimited plan');
  }
  if (!trimmed.endsWith('```')) {
    return refused('no_plan', 'the plan block was not closed');
  }
  const body = trimmed.slice(open.length, trimmed.length - 3).trim();
  if (!body) return refused('empty_plan', 'the plan block was empty');
  if (body.includes('```')) {
    return refused('ambiguous_plan', 'more than one plan block was returned');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return refused('invalid_json', 'the plan block was not valid JSON');
  }
  if (!isPlainObject(parsed)) {
    return refused('invalid_shape', 'the plan must be a JSON object');
  }
  for (const key of Object.keys(parsed)) {
    if (!TOP_FIELDS.has(key)) {
      return refused('unsupported_field', `the plan contains an unsupported field "${key}"`);
    }
  }
  if (typeof parsed.register !== 'string' || parsed.register.trim() !== expectedRegister) {
    return refused(
      'register_mismatch',
      `the plan must be for "${expectedRegister}" and nothing else`
    );
  }
  if (parsed.objective !== undefined && typeof parsed.objective !== 'string') {
    return refused('invalid_shape', 'objective must be text');
  }
  const objective =
    typeof parsed.objective === 'string' ? parsed.objective.trim().slice(0, 400) : undefined;

  const rawItems = parsed.items;
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return refused('empty_plan', 'the plan contains no items');
  }
  if (rawItems.length > MAX_ITEMS) {
    return refused('invalid_shape', `a plan is limited to ${MAX_ITEMS} items`);
  }

  const allowed = ITEM_FIELDS[expectedRegister] ?? ITEM_FIELDS.task;
  const items: Array<Record<string, unknown>> = [];

  for (let index = 0; index < rawItems.length; index += 1) {
    const rawItem = rawItems[index];
    const label = `item ${index + 1}`;
    if (!isPlainObject(rawItem)) {
      return refused('invalid_shape', `${label} is not an object`);
    }
    for (const key of Object.keys(rawItem)) {
      if (!allowed.has(key)) {
        return refused('unsupported_field', `${label} contains an unsupported field "${key}"`);
      }
    }
    if (typeof rawItem.title !== 'string' || !rawItem.title.trim()) {
      return refused('invalid_shape', `${label} has no title`);
    }
    const title = rawItem.title.trim();
    if (title.length > MAX_TITLE) {
      return refused('invalid_shape', `${label} has a title longer than ${MAX_TITLE} characters`);
    }
    if (isPlaceholder(title)) {
      return refused(
        'placeholder_content',
        `${label} still contains the template placeholder, not a real task`
      );
    }

    const item: Record<string, unknown> = { title };

    if (rawItem.description !== undefined) {
      if (typeof rawItem.description !== 'string') {
        return refused('invalid_shape', `${label} has a non-text description`);
      }
      item.description = rawItem.description.slice(0, MAX_DESCRIPTION);
    }

    // `owner` is the word models actually write; `assignee` is the canonical
    // task field. Mapping it is explicit and tested — never a silent rename of
    // an arbitrary key. Two conflicting spellings refuse the item.
    if (rawItem.assignee !== undefined && rawItem.owner !== undefined) {
      const a = typeof rawItem.assignee === 'string' ? rawItem.assignee.trim() : '';
      const o = typeof rawItem.owner === 'string' ? rawItem.owner.trim() : '';
      if (a && o && a.toLowerCase() !== o.toLowerCase()) {
        return refused('invalid_shape', `${label} has two different owners`);
      }
    }
    const owner = rawItem.assignee ?? rawItem.owner;
    if (owner !== undefined) {
      if (typeof owner !== 'string') {
        return refused('invalid_shape', `${label} has a non-text owner`);
      }
      const value = owner.trim();
      if (value) {
        if (isPlaceholder(value)) {
          return refused('placeholder_content', `${label} still contains the template owner`);
        }
        item.assignee = value;
      }
    }

    for (const field of ['dueDate', 'startDate'] as const) {
      const value = rawItem[field];
      if (value === undefined || value === null || value === '') continue;
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
        return refused(
          'invalid_shape',
          `${label} has a ${field} that is not a real YYYY-MM-DD date`
        );
      }
      if (isPlaceholder(value)) {
        return refused('placeholder_content', `${label} still contains the template date`);
      }
      item[field] = value.trim();
    }

    for (const field of ['priority', 'status'] as const) {
      const value = rawItem[field];
      if (value === undefined || value === null || value === '') continue;
      if (typeof value !== 'string') {
        return refused('invalid_shape', `${label} has a non-text ${field}`);
      }
      item[field] = value.trim();
    }

    if (rawItem.estimatedHours !== undefined && rawItem.estimatedHours !== null) {
      if (typeof rawItem.estimatedHours !== 'number' || !Number.isFinite(rawItem.estimatedHours)) {
        return refused('invalid_shape', `${label} has a non-numeric estimatedHours`);
      }
      item.estimatedHours = rawItem.estimatedHours;
    }

    if (rawItem.dependsOn !== undefined && rawItem.dependsOn !== null) {
      const deps = readDependsOn(rawItem.dependsOn);
      if ('error' in deps) return refused('invalid_shape', `${label}: ${deps.error}`);
      if (deps.values.length > 0) item.dependsOn = deps.values;
    }
    if (rawItem.dependencies !== undefined && rawItem.dependencies !== null) {
      const deps = readStringArray(rawItem.dependencies, 'dependencies');
      if ('error' in deps) return refused('invalid_shape', `${label}: ${deps.error}`);
      if (deps.values.length > 0) item.dependencies = deps.values;
    }

    items.push(item);
  }

  return {
    ok: true,
    code: 'accepted',
    reason: `accepted ${items.length} item${items.length === 1 ? '' : 's'}`,
    args: {
      register: expectedRegister,
      ...(objective ? { objective } : {}),
      items,
    },
  };
}
