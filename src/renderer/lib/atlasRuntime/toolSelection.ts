/**
 * Send the tools this turn needs, not every tool that exists.
 *
 * On local, the generated markdown catalogue IS the model's entire tool
 * knowledge — no native schemas are sent — and it costs 6,478 characters of
 * prefill on every single turn, whether the user said "búðu til verkþátt" or
 * "hvað segir útboðsskjalið um steypu". At the measured ~34 tok/s that is real
 * seconds before the first token, spent describing sixty tools to answer a
 * question about one.
 *
 * Subsetting is the largest capability gain available to the 4B, and it is
 * worth more than any prompt tuning: it is a direct, measurable cut in the
 * fixed cost of every turn, and it also narrows the choice the model has to
 * make — which is the other thing a 4B is bad at.
 *
 * **The danger is starvation**, and it is worse than the cost it saves. A tool
 * withheld is a register Atlas cannot reach, and the user sees "Atlas can't do
 * that" rather than "Atlas was slow". So the rules are asymmetric:
 *
 *   • Low confidence → send everything. Never guess narrow.
 *   • Always include the floor set, whatever the intent.
 *   • Always include every tool for a register the user actually named.
 *   • A tool belonging to no register is in the floor, never droppable.
 *
 * The register→tool mapping is DERIVED, via `toolCatalog.toolGroupKey` — the
 * same derivation the catalogue itself groups by. Add `update_rfi` to
 * `toolSchemas.ts` and it is in the RFI subset with no second edit, which is
 * the property that keeps this from becoming another hand-kept list.
 *
 * Pure: no IPC, no store.
 */

import { toolGroupKey } from '../toolCatalog';
import { isWriteOperationName } from '../writePredicate';
import type { ToolSchema } from '../toolSchemas';
import { CLAIMED_GROUP_KEYS as CLAIMED, groupKeysFor, type RegisterId, type TurnIntent, type WriteKind } from './intent';
import { isProjectScopedTool, type TurnMutationPolicy } from './turnPolicy';

/**
 * Tools that go on every turn regardless of intent.
 *
 * These are how Atlas answers at all, recovers from a wrong guess, or does the
 * thing the user asked for when the classifier missed. `global_search` and
 * `whats_next` in particular are the escape hatches: if the subset was wrong,
 * the model can still find the row.
 */
export const FLOOR_TOOLS: readonly string[] = [
  'global_search',
  'show_result',
  'whats_next',
  'list_projects',
  'list_tasks',
  'create_task',
  'update_task',
  'search_knowledge_base',
];

/**
 * Never subset below this many tools. If the intent matched only one small
 * register the model still needs room to do something else the user asks next
 * in the same turn.
 */
export const MIN_TOOLS = 8;

/**
 * The tools a DOCUMENT / WORK-PRODUCT turn may use when the effective route is
 * sent provider-native schemas (3.79.23).
 *
 * Why this is a distinct, tighter set than the full catalogue:
 *
 *   • The artifact tools are the turn's capability — creating, editing, reading,
 *     publishing and deriving tasks from a durable work product. On a native
 *     route the document authoring turn should be offered THOSE, not the ~95
 *     tools of a general chat turn: a smaller, coherent choice is what makes a
 *     model pick `create_artifact` instead of narrating the document in prose.
 *   • The grounding reads the `create_artifact` contract names (`list_tasks`,
 *     `list_rfis`, `list_risks`) stay, because a document that cites real rows
 *     needs them; `list_projects` resolves the project when none is in scope and
 *     `global_search` is the universal escape hatch.
 *
 * It is applied ON TOP of the already-authorized set (`selectTools` output), so
 * a write-kind or write-envelope constraint can still take a tool away — this
 * function can only ever NARROW, never grant.
 *
 * Not native-specific in shape: on a textual route the same names are what the
 * textual catalogue already offers for an artifact turn. The set exists so the
 * native channel is sent the same capability, not the whole catalogue.
 */
export const DOCUMENT_TOOL_NAMES: readonly string[] = [
  // The work-product capability itself.
  'create_artifact',
  'edit_artifact',
  'publish_artifact',
  'read_artifact',
  'list_artifacts',
  'extract_artifact_actions',
  'create_artifact_tasks',
  // Project resolution + the grounding reads the artifact contract names.
  'list_projects',
  'list_tasks',
  'list_rfis',
  'list_risks',
  // The universal escape hatch and the result-panel route.
  'global_search',
  'show_result',
];

/**
 * Narrow an authorized tool set to the document authoring capability.
 *
 * Returns the tools whose name is in `DOCUMENT_TOOL_NAMES`, preserving the order
 * of the input. If NONE match (e.g. the turn's envelope removed every artifact
 * tool), the input is returned unchanged — a document turn is never made worse
 * than the authorization already allowed.
 */
export function selectDocumentTools(tools: ToolSchema[]): ToolSchema[] {
  const allowed = new Set(DOCUMENT_TOOL_NAMES);
  const kept = tools.filter((t) => allowed.has(t.function.name));
  return kept.length > 0 ? kept : tools;
}

export interface ToolSelection {
  tools: ToolSchema[];
  /** True when everything was sent — low confidence, or the subset saved nothing. */
  full: boolean;
  reason: string;
  /** For diagnostics: how many were dropped. */
  dropped: number;
}

export interface SelectionOptions {
  /**
   * Subsetting only pays where prefill is expensive. On cloud the schemas are
   * free and narrowing them can only lose capability, so cloud always gets the
   * full set.
   */
  target: 'local' | 'cloud';
  intent: TurnIntent;
  /** Tools already advertised for this surface — the pool to select from. */
  available: ToolSchema[];
  /**
   * What this turn may change (`deriveTurnMutationPolicy`). Omit to advertise
   * normally — the autonomous loop and the Telegram bridge have no user message
   * to derive a policy from and must not be narrowed by one.
   */
  mutationPolicy?: TurnMutationPolicy;
  /**
   * 3.79.23 P3 — the ROUTER settled this turn as a document/work-product turn
   * (`create_artifact` / `edit_artifact` / `publish_artifact` /
   * `review_source_material`). A document turn is NOT a canonical
   * single-register write: the artifact tools must survive selection even when
   * the request's incidental noun names another register ("Búðu til
   * áhættuyfirferð" names the risk register; "Búðu til skjal" names the
   * notebook), and the single-register MUTATION constraint must not strip the
   * document engine from a turn whose whole purpose is the document. The
   * executor's authority remains the gate — this only keeps the correct tool
   * offered.
   */
  documentTurn?: boolean;
}

/**
 * Remove the write verbs this turn provably cannot need.
 *
 * Asked "Lokaðu RFI — Ítrekun: Breytingar á samningi - JAR og BUR", the local
 * 4B called `create_rfi`. It tried to CREATE a new RFI instead of closing the
 * existing one, and only failed because it could not resolve a project — had it
 * resolved one, a live ÍST 35 register would have gained a duplicate row,
 * reported as a success.
 *
 * You cannot close a row that does not exist, and you cannot "búa til" one that
 * already does. That is a certainty available to a regular expression, so the
 * wrong tool is simply not offered rather than being offered and hoped against.
 *
 * **This is a correctness constraint, not a budget optimisation**, which is why
 * it applies to CLOUD as well and runs even when the full catalogue is sent. A
 * subset that saves prefill is a nicety; a subset that cannot duplicate a
 * contractual record is a safety property.
 *
 * Both directions are dangerous and both are filtered: a create that should
 * have been an update overwrites nothing but duplicates a row; an update that
 * should have been a create edits a row nobody meant to touch.
 */
export function applyWriteKindConstraint(
  tools: ToolSchema[],
  writeKind: WriteKind
): { tools: ToolSchema[]; removed: string[] } {
  // 'unknown' covers both 'not a write' and 'named both verbs' — a compound
  // request ("lokaðu RFI-004 og búðu til verkþátt") genuinely needs both, and
  // narrowing it would break the turn. Never guess here.
  if (writeKind === 'unknown') return { tools, removed: [] };

  const forbidden =
    writeKind === 'update'
      ? /^create_/
      : writeKind === 'create'
        ? /^update_/
        : /^(create|update)_/; // delete needs neither

  const removed: string[] = [];
  const kept = tools.filter((t) => {
    if (!forbidden.test(t.function.name)) return true;
    removed.push(t.function.name);
    return false;
  });
  return { tools: kept, removed };
}

/**
 * When a turn explicitly asks to CHANGE exactly one register, do not offer that
 * change for any OTHER register.
 *
 * "Lokaðu RFI-004" must not be offered `delete_risk` or `update_task`; the write
 * is provably about one register. READ/discovery tools stay broad on purpose — a
 * write still has to resolve its target, and that means listing rows. The
 * executor remains the final authority; this only stops the turn being OFFERED a
 * mutation it cannot use, which is what turns "the model picked the wrong tool"
 * into "the model picked the right one".
 *
 * A multi-register request (two registers named in one sentence) is left alone:
 * it genuinely needs both. Same asymmetry as `applyWriteKindConstraint`.
 *
 * Applied to CLOUD as well — a correctness constraint, not a budget one.
 */
export function applySingleRegisterMutationConstraint(
  tools: ToolSchema[],
  intent: TurnIntent,
  documentTurn = false
): { tools: ToolSchema[]; removed: string[] } {
  if (!intent || intent.verb !== 'write') return { tools, removed: [] };
  if (!intent.registers || intent.registers.size !== 1) return { tools, removed: [] };
  // 3.79.23 P3 — a document turn's write is the document, not the register the
  // request happened to name ("Búðu til áhættuyfirferð" is not a risk write).
  // The mutation authority refuses any canonical write this turn did not ask
  // for; this must not pre-emptively strip the artifact tools the turn needs.
  if (documentTurn) return { tools, removed: [] };

  const wanted = groupKeysFor(intent.registers);
  const floor = new Set(FLOOR_TOOLS);
  const removed: string[] = [];
  const kept = tools.filter((t) => {
    const name = t.function.name;
    // The floor is a deliberate escape hatch — never narrowed here.
    if (floor.has(name)) return true;
    // Reads stay broad so the target can be resolved.
    if (!isWriteOperationName(name)) return true;
    const key = toolGroupKey(name);
    // A tool belonging to no register we know is undroppable (see the coverage
    // guard in the tests) — losing one is the failure this module must avoid.
    if (!CLAIMED.has(key)) return true;
    if (wanted.has(key)) return true;
    removed.push(name);
    return false;
  });
  return { tools: kept, removed };
}

/**
 * Remove project-scoped writes from a turn that did not ask for a change.
 *
 * Same reasoning as the write-kind constraint above: a review request is
 * analytical, and the model turning "review these records" into a `create_risk`
 * is the defect this closes. The refusal in `toolExecutor.execute()` is the
 * authoritative guard — this only stops the turn being OFFERED a write it
 * cannot use, which is what turns "the write was blocked" into "the analysis
 * was actually produced".
 *
 * Applied to CLOUD as well as local, for the same reason: this is a correctness
 * constraint, not a budget one. A turn that did not ask for a change has no
 * legitimate use for any of these tools.
 */
export function applyProjectWriteConstraint(
  tools: ToolSchema[],
  policy?: TurnMutationPolicy
): { tools: ToolSchema[]; removed: string[] } {
  if (!policy || policy.projectWritesAllowed) return { tools, removed: [] };
  const removed: string[] = [];
  const kept = tools.filter((t) => {
    if (!isProjectScopedTool(t.function.name)) return true;
    removed.push(t.function.name);
    return false;
  });
  return { tools: kept, removed };
}

/**
 * Remove EVERY write tool from a turn that provably asked for no canonical
 * change.
 *
 * `applyProjectWriteConstraint` above covers project-scoped writes only. A
 * prohibition ("Analyze this but don't change anything") can name a register
 * that is not project-scoped — contacts, reminders, links, folder writes — and
 * the executor's envelope refuses those, but the model should not be offered
 * them at all. Same reasoning as the two constraints above: offering a tool the
 * turn cannot use turns a clean "nothing was changed" into a model mistake.
 *
 * This is a correctness constraint, applied to CLOUD as well: a turn that did
 * not ask for a change has no legitimate use for any mutation tool.
 *
 * Stage 3 adds the PROPOSAL turn to the same rule. "Leggðu til þrjú RFI" /
 * "Suggest three RFIs" asks for a proposal SET, so every canonical write is
 * removed while `propose_canonical_records` — a READ — stays. A model that is
 * not offered `create_rfi` cannot choose it, and the `proposalOnly` envelope
 * refuses it if the model emits one anyway.
 */
export function applyNoWriteConstraint(
  tools: ToolSchema[],
  intent: TurnIntent
): { tools: ToolSchema[]; removed: string[] } {
  if (!intent?.noWrite && !intent?.proposal && !intent?.mailboxReview) return { tools, removed: [] };
  const removed: string[] = [];
  const kept = tools.filter((t) => {
    if (!isWriteOperationName(t.function.name)) return true;
    removed.push(t.function.name);
    return false;
  });
  return { tools: kept, removed };
}

export function selectTools(opts: SelectionOptions): ToolSelection {
  const chosen = selectByRegister(opts);
  // Both constraints are applied LAST and unconditionally, so the
  // full-catalogue fallbacks above cannot quietly re-offer a tool this turn
  // must not use.
  const writeKind = applyWriteKindConstraint(chosen.tools, opts.intent.writeKind);
  const singleRegister = applySingleRegisterMutationConstraint(
    writeKind.tools,
    opts.intent,
    opts.documentTurn === true
  );
  const projectWrite = applyProjectWriteConstraint(singleRegister.tools, opts.mutationPolicy);
  const noWrite = applyNoWriteConstraint(projectWrite.tools, opts.intent);
  const removed =
    writeKind.removed.length + singleRegister.removed.length + projectWrite.removed.length + noWrite.removed.length;
  if (removed === 0) return chosen;

  const reasons: string[] = [];
  if (writeKind.removed.length > 0) {
    reasons.push(
      `${writeKind.removed.length} ${opts.intent.writeKind === 'update' ? 'create_*' : 'update_*'} tool(s) the turn cannot need`
    );
  }
  if (singleRegister.removed.length > 0) {
    reasons.push(`${singleRegister.removed.length} other-register mutation(s) on a single-register write`);
  }
  if (projectWrite.removed.length > 0) {
    reasons.push(`${projectWrite.removed.length} project-write tool(s) on a review-only turn`);
  }
  if (noWrite.removed.length > 0) {
    reasons.push(
      `${noWrite.removed.length} write tool(s) on a ${
        opts.intent.mailboxReview ? 'mailbox-review' : opts.intent.proposal ? 'proposal' : 'no-write'
      } request`
    );
  }

  return {
    ...chosen,
    tools: noWrite.tools,
    // `chosen.full` must NOT survive this spread. `selectByRegister` returns
    // `full: true` for cloud (and for local's "too small"/"saved nothing"
    // fallbacks) — every one of those paths means "chosen.tools IS the
    // catalogue callers should treat as complete." A constraint just made that
    // false: `tools` is now genuinely narrower than `chosen.tools`.
    // Proven live: on a CREATE turn, cloud's `full` stayed `true` after 19
    // update_* tools were dropped, so `buildAssistantPrompt`'s
    // `selection.full ? undefined : new Set(...)` treated a real, correct
    // narrowing as "nothing to apply" and rendered the unfiltered catalogue
    // — silently discarding exactly the removal this function just computed.
    full: false,
    reason: `${chosen.reason}; dropped ${reasons.join('; ')}`,
    dropped: chosen.dropped + removed,
  };
}

function selectByRegister(opts: SelectionOptions): ToolSelection {
  const { target, intent, available } = opts;

  if (target === 'cloud') {
    return { tools: available, full: true, reason: 'cloud — schemas are free', dropped: 0 };
  }

  // A turn we could not classify gets everything. Guessing narrow here is how a
  // register becomes silently unreachable.
  if (!intent.confident) {
    return {
      tools: available,
      full: true,
      reason: 'intent unclear — sending the full catalogue rather than guessing',
      dropped: 0,
    };
  }

  const wantedGroups = groupKeysFor(intent.registers);
  // 3.79.23 P3 — a document turn keeps the artifact tools whatever register its
  // request's own noun names (see `documentTurn` in `SelectionOptions`).
  if (opts.documentTurn === true) {
    for (const key of groupKeysFor(['artifact'] as Iterable<RegisterId>)) wantedGroups.add(key);
  }
  const floor = new Set(FLOOR_TOOLS);

  const keep = available.filter((t) => {
    const name = t.function.name;
    if (floor.has(name)) return true;
    const key = toolGroupKey(name);
    // A tool that belongs to no register we know is undroppable — see the
    // coverage guard in the tests. Losing one silently is the failure this
    // module must never cause.
    if (!CLAIMED.has(key)) return true;
    return wantedGroups.has(key);
  });

  // Too small to be useful, or too close to the full set to be worth it.
  if (keep.length < MIN_TOOLS || keep.length >= available.length - 2) {
    return {
      tools: available,
      full: true,
      reason:
        keep.length < MIN_TOOLS
          ? 'subset too small to be safe — sending the full catalogue'
          : 'subset saved nothing worth the risk',
      dropped: 0,
    };
  }

  const named = [...intent.registers].join(', ');
  return {
    tools: keep,
    full: false,
    reason: `narrowed to ${keep.length}/${available.length} for: ${named}`,
    dropped: available.length - keep.length,
  };
}
