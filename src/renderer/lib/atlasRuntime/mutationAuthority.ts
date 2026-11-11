/**
 * Mutation authority — the ONE runtime-enforceable permission boundary for
 * mutations executed through `toolExecutor`.
 *
 * v3.79.23 Checkpoint 2b-1.
 *
 * The invariant (the security contract this module implements):
 *
 *   A model-origin mutation executes only when an independently established,
 *   current and valid authority grant covers that exact operation, target and
 *   permitted field/value changes. The user's message and trusted application
 *   state may establish a grant. The model's tool selection, arguments,
 *   reasoning and tool results may never create one.
 *
 * This module is DELIBERATELY a leaf-ish module: it imports the canonical
 * family derivation (`toolCatalog.toolGroupKey`) and the write predicate
 * (`writePredicate.isWriteOperationName`), and nothing from `toolExecutor`.
 * The executor imports THIS module, never the other way round.
 *
 * ── Scope of checkpoint 2b-1 ──────────────────────────────────────────────
 *
 * The module provides TRUSTED ORIGIN + RESOLVED-AUTHORITY INFRASTRUCTURE with
 * no unsafe implicit grants:
 *   • every chat-origin turn declares an authority whose grants are resolved
 *     deterministically from the user's OWN message and app-resolved rows
 *     (`atlasRuntime/chatAuthority.resolveChatMutationAuthority`, 2b-2). A chat
 *     write with no matching grant REFUSES;
 *   • each trusted non-chat subsystem declares its OWN bounded authority;
 *   • a mutation with no authority, or with a forged/cloned/serialized one,
 *     REFUSES;
 *   • an unknown/undescriptored mutator is still gated because the gate keys on
 *     `isWriteOperationName`, never on a descriptor being present.
 *
 * ── Per-grant cardinality (2b-2) ──────────────────────────────────────────
 *
 * A resolved grant is a permission for ONE operation. A `cardinality: 'single'`
 * grant is consumed by its first APPLIED call and cannot be replayed within the
 * turn; a write that changed nothing RELEASES it (a genuine retry stays
 * possible). The consumption marker is private, per-grant and reserved
 * atomically inside the synchronous gate.
 *
 * ── Non-forgeability ──────────────────────────────────────────────────────
 *
 * `Object.freeze(authority)` is INSUFFICIENT: it does not make the contents of
 * a `Set`/`Map`/nested array immutable. So:
 *   • the ONLY runtime validity check is the private `WeakSet` identity
 *     (`isTurnMutationAuthority`) — a plain object, a spread copy, a clone, a
 *     `structuredClone`, a JSON round-trip or a model-supplied object can never
 *     be in it;
 *   • every piece of authority STATE that the gate actually consults (origin,
 *     project binding, grants, scope, one-shot consumption) is copied into a
 *     private module `WeakMap` at construction. Mutating the exposed object —
 *     including `.add()` on the exposed `toolFamilies` Set, `.push()` on
 *     `grants`, or reassigning any field — cannot widen authority, because the
 *     gate never reads the exposed object;
 *   • the consumption marker is private and is only ever written by
 *     `authorizeMutation` / `finalizeMutationAuthority`, never by a caller.
 *
 * The mutating test `mutationAuthority.test.ts` attempts each of those mutations
 * explicitly.
 */

import { toolGroupKey } from '../toolCatalog';
import { isWriteOperationName } from '../writePredicate';
import { looksLikeUuid } from '../targetResolution';
import { normalizeRef } from './entityPreflight';
import type { ProjectScopeState } from './entityPreflight';
import { isProjectContainerWrite, isProjectScopedTool } from './turnPolicy';
import type { RegisterId } from './intent';

// ── Public types ─────────────────────────────────────────────────────────────

export type MutationOperation = 'create' | 'update' | 'delete';

/**
 * Where a mutation came from. There is deliberately NO generic `system`
 * escape hatch: each trusted subsystem names itself, and `telegram` is absent
 * because Telegram-origin writes FAIL CLOSED at 2b-1 (its model-generated tool
 * calls carry no originating user message, so no authority can be established).
 */
export type MutationOrigin =
  | 'chat'
  | 'autonomous'
  | 'playbook'
  // A user-enabled Workflow Rule. It carries only the rule's own tool and its
  // project, and is treated like autonomous work by the approval policy: a
  // high-impact action still requires a person.
  | 'workflow-rule'
  | 'scaffold'
  | 'approved-proposal'
  | 'deterministic'
  | 'dev-seed';

/** The user's own clause a grant was resolved from (copied verbatim). */
export interface GrantClauseProvenance {
  clause: string;
  instruction: string;
  start: number;
  end: number;
}

/**
 * A resolved, enforceable write grant. Produced by a trusted resolver (2b-2's
 * `resolveChatAuthority`, or a trusted system call site) — NEVER by the model.
 */
export interface ResolvedWriteGrant {
  operation: MutationOperation;
  /** `toolGroupKey(tool)` — the family this grant authorises. */
  family: string;
  register: RegisterId;
  /** update/delete: the ONE pre-resolved existing row id (never model-supplied). */
  exactTargetId?: string;
  /**
   * The name a call may address the bound row by when it carries no id. On an
   * app-resolved artifact edit/publish grant this is the document's OWN canonical
   * title, copied from the artifact the application read — so a name-addressed
   * call is accepted only when it names exactly the document the app resolved.
   *
   * On a Mission create grant it is the TARGET RECORD the mission monitors (an
   * existing RFI/deliverable), not the Mission row being created: the model's
   * `entityName` must repeat it.
   */
  targetName?: string;
  /**
   * Additional app-resolved aliases for the bound target. The application may
   * know a row by its reference AND its label ("RFI-777" / "Steypa í
   * varðveisluhúsi"); a name-addressed call may use either. Never model-supplied,
   * and an alias outside this list is refused exactly like any other name.
   */
  targetAliases?: readonly string[];
  /** Field-level restriction (2c). Absent = the register's normal field set. */
  allowedFields?: readonly string[];
  /** field -> the ONLY permitted values (2c status reports). */
  allowedValues?: ReadonlyMap<string, readonly string[]>;
  /**
   * `batch` (2026-11-06) — ONE app-derived authorisation for a BOUNDED task
   * batch. It covers exactly the tool in `batch.tool`, at most
   * `batch.maxItems` tasks, and — when `setId`/`itemIds` are present — exactly
   * the reviewed proposal items. It is consumed like a single grant: the whole
   * batch is one decision, and a second call is a replay.
   */
  cardinality: 'single' | 'unbounded' | 'batch';
  batch?: {
    /** The only tool this batch authorises. */
    tool: string;
    /** The maximum number of tasks the one call may contain. */
    maxItems: number;
    /** For an approved proposal set: the app-owned set identity. */
    setId?: string;
    /** For an approved proposal set: the app-resolved item ids. */
    itemIds?: readonly string[];
  };
  clauseProvenance: GrantClauseProvenance;
}

/** Compile-time brand only; runtime validity is the private `WeakSet`. */
declare const kMutationAuthority: unique symbol;

export interface TurnMutationAuthority {
  /** Compile-time ergonomics ONLY. Never the runtime check. */
  readonly [kMutationAuthority]: true;
  readonly origin: MutationOrigin;
  readonly turnId?: string;
  /** Project the user/app established for this execution, if any. */
  readonly projectBinding?: string;
  readonly grants: readonly ResolvedWriteGrant[];
  /** system origins only: the exact tool families/names this execution may touch. */
  readonly toolFamilies?: ReadonlySet<string>;
  readonly oneShot?: boolean;
  readonly producedAt: number;
}

export type MutationAuthRule =
  | 'NO_AUTHORITY'
  | 'INVALID_AUTHORITY'
  | 'NO_MATCHING_GRANT'
  | 'OUT_OF_SCOPE'
  | 'PROJECT_MISMATCH'
  | 'ARGS_MISMATCH'
  | 'REPLAY';

export interface MutationAuthorizationResult {
  allowed: boolean;
  rule?: MutationAuthRule;
  /** One honest sentence naming why the mutation was refused. */
  reason?: string;
}

// ── Private, non-forgeable runtime state ─────────────────────────────────────

interface AuthorityState {
  origin: MutationOrigin;
  turnId?: string;
  projectBinding?: string;
  /**
   * The app-established NAME of the bound project, when the caller has one.
   * A model may address the bound project by either its canonical id or the
   * name the user/app established; a DIFFERENT name is still refused. This is
   * never model-supplied — it comes from the same preflight that produced the
   * binding — and a name-only call is still re-resolved and scope-checked by
   * the handler.
   */
  projectBindingName?: string;
  grants: readonly ResolvedWriteGrant[];
  /** Exact tool names AND family keys this authority may touch. */
  allowed: ReadonlySet<string>;
  oneShot: boolean;
  /** Canonical JSON of the exact approved args, when the authority is content-bound. */
  boundArgs?: string;
  consumed: boolean;
  reserved: boolean;
  /**
   * Per-grant consumption for a chat authority (2b-2). A `cardinality: 'single'`
   * grant is consumed by its first APPLIED call and may not be replayed; a write
   * that did not apply releases it so a genuine retry is allowed. Private: a
   * caller cannot read or reset it.
   */
  grantConsumed: boolean[];
  /**
   * Grant indices reserved by an in-flight `authorizeMutation` but not yet
   * finalised, as a STACK so nested `execute()` calls are scoped correctly. A
   * `-1` entry is an unbounded grant (nothing to release).
   */
  grantReservations: number[];
}

const TRUSTED: WeakSet<object> = new WeakSet();
const STATE: WeakMap<object, AuthorityState> = new WeakMap();

export function isTurnMutationAuthority(value: unknown): value is TurnMutationAuthority {
  return typeof value === 'object' && value !== null && TRUSTED.has(value as object);
}

function stateOf(authority: unknown): AuthorityState | undefined {
  if (!isTurnMutationAuthority(authority)) return undefined;
  return STATE.get(authority as object);
}

/** Deep-freeze a grant (and its map/array members) so a caller cannot alter it. */
function freezeGrant(grant: ResolvedWriteGrant): ResolvedWriteGrant {
  if (grant.allowedValues) {
    const copy = new Map<string, readonly string[]>();
    for (const [k, v] of grant.allowedValues) copy.set(k, Object.freeze([...v]));
    (grant as any).allowedValues = copy;
    Object.freeze(copy);
  }
  if (grant.allowedFields) (grant as any).allowedFields = Object.freeze([...grant.allowedFields]);
  if (grant.targetAliases) (grant as any).targetAliases = Object.freeze([...grant.targetAliases]);
  if (grant.batch) {
    const batch = { ...grant.batch };
    if (batch.itemIds) batch.itemIds = Object.freeze([...batch.itemIds]);
    (grant as any).batch = Object.freeze(batch);
  }
  return Object.freeze(grant);
}

interface CreateAuthorityParams {
  origin: MutationOrigin;
  turnId?: string;
  projectBinding?: string;
  projectBindingName?: string;
  grants?: readonly ResolvedWriteGrant[];
  /** Exact tool names this authority may touch (system origins). */
  tools?: readonly string[];
  /** Family/group keys this authority may touch (system origins). */
  toolFamilies?: readonly string[];
  oneShot?: boolean;
  /** When present, the call's args must canonical-equal this bound value. */
  boundArgs?: unknown;
}

/**
 * The ONE authority constructor. Not exported for general use: callers go
 * through `createChatMutationAuthority` or `createSystemAuthority`, which name
 * their origin explicitly.
 */
function buildAuthority(params: CreateAuthorityParams): TurnMutationAuthority {
  const grants = (params.grants ?? []).map((g) => freezeGrant({ ...g }));
  const allowed = new Set<string>();
  for (const t of params.tools ?? []) allowed.add(t);
  for (const f of params.toolFamilies ?? []) allowed.add(f);
  const frozenAllowed: ReadonlySet<string> = Object.freeze(allowed);

  const state: AuthorityState = {
    origin: params.origin,
    turnId: params.turnId,
    projectBinding: params.projectBinding,
    projectBindingName: params.projectBindingName,
    grants: Object.freeze(grants),
    allowed: frozenAllowed,
    oneShot: params.oneShot === true,
    boundArgs: params.boundArgs === undefined ? undefined : canonicalJson(params.boundArgs),
    consumed: false,
    reserved: false,
    grantConsumed: grants.map(() => false),
    grantReservations: [],
  };

  // The object the caller sees. Its collections are copies; the gate reads the
  // private `state` above, so mutating these cannot widen authority.
  const authority = {
    origin: params.origin,
    turnId: params.turnId,
    projectBinding: params.projectBinding,
    grants: Object.freeze([...grants]),
    toolFamilies: new Set<string>(allowed),
    oneShot: params.oneShot === true,
    producedAt: Date.now(),
  } as unknown as TurnMutationAuthority;

  Object.freeze(authority);
  TRUSTED.add(authority as object);
  STATE.set(authority as object, state);
  return authority;
}

/**
 * The chat authority for ONE user turn. At 2b-1 it carries NO grants: every
 * chat-origin write refuses. `grants` becomes meaningful only in 2b-2.
 */
export function createChatMutationAuthority(params: {
  turnId?: string;
  projectBinding?: string;
  projectBindingName?: string;
  grants?: readonly ResolvedWriteGrant[];
} = {}): TurnMutationAuthority {
  return buildAuthority({
    origin: 'chat',
    turnId: params.turnId,
    projectBinding: params.projectBinding,
    projectBindingName: params.projectBindingName,
    grants: params.grants ?? [],
  });
}

/**
 * A trusted non-chat authority. The subsystem must NAME its scope (exact tools
 * and/or tool families); an empty scope is permitted but then matches nothing,
 * so every write fails closed — a subsystem that cannot name its scope refuses
 * rather than being exempted.
 *
 * `projectId` binds the authority to one project: a call naming a DIFFERENT
 * project is refused. `boundArgs` binds it to the exact approved arguments.
 */
export function createSystemAuthority(params: {
  subsystem: Exclude<MutationOrigin, 'chat'>;
  projectId?: string;
  tools?: readonly string[];
  toolFamilies?: readonly string[];
  oneShot?: boolean;
  boundArgs?: unknown;
  turnId?: string;
}): TurnMutationAuthority {
  if (!params || !params.subsystem || String(params.subsystem) === 'chat') {
    throw new Error('createSystemAuthority requires an explicit non-chat subsystem');
  }
  return buildAuthority({
    origin: params.subsystem,
    turnId: params.turnId,
    projectBinding: params.projectId,
    tools: params.tools,
    toolFamilies: params.toolFamilies,
    oneShot: params.oneShot,
    boundArgs: params.boundArgs,
  });
}

/** True only in a development/test runtime — never in a packaged build. */
function isDevRuntime(): boolean {
  try {
    // Vite injects `import.meta.env`; DEV is false in a production build.
    const env = (import.meta as any)?.env;
    if (env && typeof env.DEV === 'boolean') return env.DEV;
  } catch {
    /* not a Vite runtime */
  }
  try {
    const nodeEnv = (globalThis as any)?.process?.env?.NODE_ENV;
    const vitest = (globalThis as any)?.process?.env?.VITEST;
    return nodeEnv === 'test' || Boolean(vitest);
  } catch {
    return false;
  }
}

/**
 * A dev/test-only authority for the sample-data seeder. Returns `null` in a
 * packaged production runtime, so the seeder's writes fail closed there.
 */
export function createDevSeedAuthority(params: {
  tools?: readonly string[];
  projectBinding?: string;
} = {}): TurnMutationAuthority | null {
  if (!isDevRuntime()) return null;
  return createSystemAuthority({
    subsystem: 'dev-seed',
    projectId: params.projectBinding,
    tools: params.tools,
  });
}

// ── Operation / family derivation ────────────────────────────────────────────

const CREATE_PREFIXLESS = new Set<string>([
  'analyze_and_create_tasks',
  'watch_for_event',
  'autonomous_add_goal',
  'scaffold_project_comprehensive',
  'apply_workflow_proposals',
  'promote_memory',
]);
const UPDATE_PREFIXLESS = new Set<string>([
  'undo_last',
  'undo_operation',
  'autonomous_complete_goal',
  'autonomous_enable',
  'refine_scaffold',
  'resolve_open_loop',
]);
const DELETE_PREFIXLESS = new Set<string>(['retract_memory']);

/**
 * Which of the three primary kinds a WRITE performs.
 *
 * The classifier is name-based, mirroring `writePredicate`. A written prefix
 * that is not specifically mapped defaults to `'update'` — the LOOSEST of the
 * three, so an undescriptored create can never match a create grant by
 * accident. At 2b-1 this matters only for `matchGrant` (chat grants are empty);
 * full descriptors arrive in 2b-3. An unknown name still requires authority,
 * so a missing descriptor never turns a mutation into a permitted one.
 */
export function mutationOperationOf(name: string): MutationOperation {
  const n = String(name ?? '').toLowerCase();
  if (DELETE_PREFIXLESS.has(n) || n.startsWith('delete_') || n.startsWith('unlink_')) return 'delete';
  if (n === 'folder_delete') return 'delete';
  if (CREATE_PREFIXLESS.has(n)) return 'create';
  if (UPDATE_PREFIXLESS.has(n)) return 'update';
  if (n.startsWith('create_') || n.startsWith('add_') || n.startsWith('log_') || n.startsWith('save_')) {
    return 'create';
  }
  if (n.startsWith('schedule_') || n.startsWith('sync_') || n.startsWith('send_') || n.startsWith('link_')) {
    return 'create';
  }
  // An upsert targets an EXISTING identity (the unique key) and changes it;
  // classified as an update so a create grant can never authorise it by
  // accident. The dedicated readiness resolver issues the matching grant.
  if (n.startsWith('upsert_')) return 'update';
  // Attaching a document to a meeting brings a durable association into
  // existence, exactly like `add_`/`link_` — so a meeting-register `create`
  // grant covers it. Classified as 'update' before this, which no chat grant
  // could match.
  if (n.startsWith('attach_')) return 'create';
  // 2026-11-10 — `annotate_pdf` produces ONE new annotated document. It is a
  // create, not an update; without this it fell to the default `update` and a
  // create grant could never match it (NO_MATCHING_GRANT on a legitimate turn).
  if (n.startsWith('annotate_')) return 'create';
  // 2026-11-10 — the rest of the file toolset. `merge_pdfs`, `split_pdf`,
  // `rotate_pdf` and `export_docx_pdf` each produce a NEW file, so their
  // authority operation is create; without this they fell to the default
  // `update` and a create grant could never match (NO_MATCHING_GRANT).
  if (
    n.startsWith('merge_') ||
    n.startsWith('split_') ||
    n.startsWith('rotate_') ||
    n.startsWith('export_')
  ) {
    return 'create';
  }
  if (n === 'folder_write_file' || n === 'folder_create_directory') return 'create';
  if (
    n.startsWith('update_') ||
    n.startsWith('edit_') ||
    n.startsWith('rename_') ||
    n.startsWith('reschedule_') ||
    n.startsWith('reanalyze_') ||
    n.startsWith('resolve_') ||
    n.startsWith('undo_') ||
    n.startsWith('publish_')
  ) {
    return 'update';
  }
  return 'update';
}

/** The family key for a tool — the canonical `toolGroupKey` derivation. */
export function mutationFamilyOf(name: string): string {
  // `create_document` files a generated file into the notebook library. It is a
  // document-producing write, so it shares the artifact create grant: ONE
  // document-producing write per turn, whichever tool the model chose. Without
  // this it derived the family `document`, for which no register resolver can
  // issue a grant, so a model-invoked `create_document` was always refused even
  // on a turn whose whole point was a report.
  if (name === 'create_document') return 'artifact';
  return toolGroupKey(name);
}

// ── Target / args helpers ────────────────────────────────────────────────────

/** Stable JSON (object keys sorted) so a bound-args comparison is order-free. */
function canonicalJson(value: unknown): string {
  try {
    // A key-sorting replacer: JSON.stringify walks the structure; this only
    // rewrites each object with sorted keys. Deliberately NOT a self-recursive
    // helper of our own (the repository's `noSelfRecursiveHelpers` guard bans
    // that shape, and a hand-rolled walk added nothing).
    return (
      JSON.stringify(value, (_key, v) => {
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          const source = v as Record<string, unknown>;
          const ordered: Record<string, unknown> = {};
          for (const k of Object.keys(source).sort()) ordered[k] = source[k];
          return ordered;
        }
        return v;
      }) ?? ''
    );
  } catch {
    return '';
  }
}

function projectArgOf(args: Record<string, any> | undefined): string | undefined {
  const raw = args?.projectId ?? args?._projectName;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
}

function callTargetId(args: Record<string, any> | undefined): string | undefined {
  const raw = args?.id ?? args?.targetId;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
}

/**
 * The NAME a call addresses its target by, when it carries no id. The aliases
 * and their order match `resolveArtifactForTool` (`id`, then `targetName`, then
 * `artifactName`), so the gate and the handler agree on what the call named.
 *
 * A Mission addresses its TARGET RECORD through `entityName` — the Mission row
 * itself does not exist yet, so the name the grant binds is the row being
 * monitored. Reading it here is what lets the same name check cover both.
 *
 * A register update may name its row by the register's own lookups
 * (`update_rfi` reads `rfiNo`/`rfiNumber`/`subject`; `update_deliverable` reads
 * `code`, and treats `title` as the lookup only when no id was supplied). These
 * are the SAME keys the handler resolves with, so the gate judges exactly the
 * name the write will use — and only against app-resolved aliases.
 */
function callTargetName(
  args: Record<string, any> | undefined,
  family?: string
): string | undefined {
  // A register's lookup keys are SELECTORS: they name the row only when the call
  // has no id. With an id present the handler resolves by the id, so a lookup
  // value beside it is ignored (and a differing `subject` must not turn an
  // otherwise-authorised write into a refusal — the pre-2.6 contract).
  const hasId =
    (typeof args?.id === 'string' && args.id.trim().length > 0) ||
    (typeof args?.targetId === 'string' && args.targetId.trim().length > 0);
  let raw: unknown;
  if (family === 'mission') raw = args?.entityName ?? args?.targetName ?? args?.artifactName;
  else if (family === 'rfi') {
    raw = args?.targetName ?? (hasId ? undefined : args?.rfiNo ?? args?.rfiNumber ?? args?.subject);
  } else if (family === 'deliverable') {
    // `title` is a RENAME when an id is present and the lookup when it is not —
    // the same rule `pickUpdateReference` applies.
    raw = args?.targetName ?? (hasId ? undefined : args?.code ?? args?.title);
  } else if (family === 'watch_for_event') {
    // A watch names its target through `entityName`; the handler resolves that
    // exact key inside the project. The grant binds the app-resolved reference
    // and label, so the model may echo either but cannot substitute another row.
    raw = args?.entityName ?? args?.targetName;
  } else if (family === 'project' || family === 'project_profile') {
    // The project CONTAINER's own selector. `name` is deliberately NOT read:
    // on `update_project` it is a RENAME, not a way to name the row.
    raw = args?.targetName ?? args?._projectName;
  } else raw = args?.targetName ?? args?.artifactName;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
}

/**
 * Does a project-CONTAINER call address the bound project?
 *
 * `id` may be a canonical UUID OR a project name (both `update_project` and
 * `update_project_profile` advertise that). A non-UUID `id` is a NAME in this
 * codebase, exactly as the handlers resolve it. A name must agree with the
 * app-established binding name — the model cannot introduce one.
 */
function containerIdentityMatches(
  tool: string,
  args: Record<string, any> | undefined,
  bindingId: string,
  bindingName: string | undefined
): boolean {
  const targetId = callTargetId(args);
  const idIsUuid = !!targetId && looksLikeUuid(targetId);
  const targetName =
    callTargetName(args, mutationFamilyOf(tool)) ?? (targetId && !idIsUuid ? targetId : undefined);
  return idIsUuid
    ? targetId === bindingId
    : !!targetName && matchesProjectBinding(targetName, bindingId, bindingName);
}

/**
 * Title/name comparison for a name-addressed call: only what carries no meaning
 * is normalised — case, whitespace runs and which dash was typed. The row stores
 * "samningi - JAR" and a request may type an em-dash; treating those as different
 * is how a match that should be certain silently fails.
 */
function normaliseGrantName(value: string): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\u2010-\u2015\u2212-]+/gu, '-')
    .replace(/\s+/gu, ' ');
}

/**
 * Does a name-addressed call repeat a name the grant binds?
 *
 * Titles compare on case/whitespace/dash only (the rule above). A Mission may
 * also bind a REFERENCE, and `RFI-4` and `RFI-004` are the same reference to the
 * app — `normalizeRef` is the ONE reference normaliser, so the mission family
 * gets that second comparison. Everything else is unchanged: an alias outside
 * the grant's own list is refused.
 */
function grantNameMatches(
  callName: string,
  grant: ResolvedWriteGrant,
  family: string
): boolean {
  const bound = [grant.targetName, ...(grant.targetAliases ?? [])].filter(
    (n): n is string => typeof n === 'string' && n.trim().length > 0
  );
  if (bound.length === 0) return false;
  // A register reference and its row label share one comparison: `RFI-4` and
  // `RFI-004` are the same reference to the app, and a deliverable's `AF-102`
  // is typed exactly. `normalizeRef` is the ONE reference normaliser.
  const byReference = family === 'mission' || family === 'rfi' || family === 'deliverable' || family === 'watch_for_event';
  return bound.some(
    (name) =>
      normaliseGrantName(name) === normaliseGrantName(callName) ||
      (byReference && normalizeRef(name) === normalizeRef(callName))
  );
}

/**
 * Does a call's project argument name the BOUND project?
 *
 * The binding is the app-established id. The optional bound NAME comes from the
 * same preflight, so a model that repeats the name the user/app established
 * (the ordinary cross-project request shape: "… in Project X") is still inside
 * the authority. Any OTHER name or id is refused — and the handler re-resolves
 * the name and re-checks it against the trusted project scope, so this is a
 * syntactic agreement check, never an identification.
 */
function matchesProjectBinding(
  callProject: string | undefined,
  bindingId: string | undefined,
  bindingName: string | undefined
): boolean {
  if (!callProject) return true;
  if (bindingId && callProject === bindingId) return true;
  if (bindingName && normaliseGrantName(callProject) === normaliseGrantName(bindingName)) {
    return true;
  }
  return false;
}

// ── Grant matching (chat-origin) ──────────────────────────────────────────────

interface GrantMatch {
  ok: boolean;
  reason?: string;
}

/** The one honest sentence shared by every "not covered" refusal. */
const GRANT_MISS_REASON = "that change is not covered by the request's authority";

/** `status` values compare case- and separator-insensitively ("in-progress" = "in_progress"). */
function normaliseGrantValue(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

// ── Chat single-record tool allowlist (2b-2) ─────────────────────────────────
//
// A chat grant authorises ONE user-requested record operation. It must NOT be
// matchable by a tool whose semantics can mutate MORE than the one record the
// request bound — a batch/fan-out tool (`update_tasks`), a coordinator that
// fans out into nested writes, or any implementation that redirects a write
// through a different target argument. `toolGroupKey` alone cannot separate
// `update_task` from `update_tasks` (both derive `task`), so membership is
// EXPLICIT: the exact tool names a chat single-record grant may authorise,
// enumerated from the real handlers' semantics. A tool absent here is refused
// (NO_MATCHING_GRANT) — the fail-closed direction. Batch authorization is
// deferred to 2b-3.
const CHAT_SINGLE_RECORD_TOOLS: ReadonlySet<string> = new Set([
  // Tasks
  'create_task', 'update_task', 'delete_task',
  // RFI Log
  'create_rfi', 'update_rfi', 'delete_rfi',
  // Risks
  'create_risk', 'update_risk', 'delete_risk',
  // Notes
  'create_note', 'update_note', 'delete_note',
  // Change orders
  'create_change_order', 'update_change_order', 'delete_change_order',
  // Submittals
  'create_submittal', 'update_submittal', 'delete_submittal',
  // Transmittals
  'create_transmittal', 'update_transmittal',
  // Deliverables
  'create_deliverable', 'update_deliverable', 'delete_deliverable',
  // Contacts
  'create_contact', 'update_contact',
  // Reminders (M1). Creates exactly ONE deferred intent (or one Routine) row;
  // it fans out into nothing. Without this membership the reminder grant could
  // never match, so a chat-created reminder was refused as unauthorised.
  'schedule_reminder',
  // Calendar. `sync_calendar` is ONE deterministic operation whose confirmed
  // write is bounded to ONE resolved project and the reviewed occurrences
  // (`calendarSense`), so a single-cardinality chat grant is its correct
  // identity — without this membership the request could never match it.
  'create_event', 'update_event', 'delete_event', 'sync_calendar',
  // Meeting minutes / attachment (fundargerð). `attach_meeting_minutes` files
  // a document against ONE resolved meeting and `create_meeting_minutes`
  // creates ONE record — both single-record, both in family `meeting_minute`.
  'create_meeting_minutes', 'attach_meeting_minutes',
  // 3.79.30 (Phase 1) — meeting-minutes EDIT and coordination readiness.
  //
  // `update_meeting_minutes` patches ONE existing record by id (the app
  // resolves the row before inference; a model-supplied id is never consulted
  // here) and its handler patches only supplied fields. `upsert_coordination_
  // readiness` writes ONE discipline's self-report for one gate/day; its
  // identity is (project, discipline, gate, day) and the handler refuses an
  // out-of-project gate and a no-op. Both are single-record operations, so a
  // single-cardinality grant can cover them — but only an exact-tool grant
  // (`family` = the tool name), because neither derives a register family.
  'update_meeting_minutes',
  'upsert_coordination_readiness',
  // Work products. `create_artifact` creates a durable document; `edit_artifact`
  // appends a revision to an EXISTING one and `publish_artifact` renders and
  // files a formal document FROM one. Each is a single-record operation on
  // exactly one document, and each carries its own group key
  // (`toolGroupKey` strips no `edit_`/`publish_` verb), so a grant bound to one
  // of them can never be matched by another. All three are admitted here; the
  // 2b-2 register resolver issues only the create grant, and the app-resolved
  // edit/publish grants come from `chatAuthority.resolveArtifactMutationGrants`.
  'create_artifact',
  'create_document',
  // 2026-11-10 — `annotate_pdf` produces ONE new annotated PDF document from
  // ONE project-linked source. It is a file-producing write like
  // `create_document`; without this membership the grant above could never
  // match and a legitimate request would be refused as unauthorised.
  'annotate_pdf',
  // 2026-11-10 — the rest of the professional file set. Each produces exactly
  // ONE new file from ONE verified project source (or from app-authorized
  // content), so a single-cardinality grant is its correct identity. Without
  // this membership a legitimate `create_docx` / `create_xlsx` / `create_pptx`
  // / `edit_image` was refused as "not covered by the request's authority" —
  // measured live, despite the grant family and operation matching.
  'create_pdf',
  'merge_pdfs',
  'split_pdf',
  'rotate_pdf',
  'create_docx',
  'edit_docx',
  'export_docx_pdf',
  'create_xlsx',
  'edit_xlsx',
  'create_pptx',
  'edit_image',
  'edit_artifact',
  'publish_artifact',
  // Delivery 6 — a Mission. `create_mission` persists exactly ONE commitment row
  // (the duplicate guard refuses a second responsibility for the same target),
  // and it fans out into nothing: no worker, no tool call, no execution. Without
  // this membership the Mission create grant could never match, so a legitimate
  // "Fylgdu X eftir" was refused as unauthorised.
  'create_mission',
  // Delivery 5 — an EVENT WATCH. `watch_for_event` persists exactly ONE
  // event-triggered commitment row (the duplicate guard refuses an equivalent
  // observer) and fans out into nothing at creation time. Its grant is
  // CREATE-ONLY and target/event-bound; without this membership the watch
  // grant could never match, so the native Part 18 was refused.
  'watch_for_event',
  // N-01 — the project CONTAINER. Both are advertised, single-project updates
  // whose handler resolves the target, checks the turn's project authority and
  // re-reads the lifecycle on the RESOLVED project before writing. Without this
  // membership a `project` chat grant could never match, so `update_project`
  // and `update_project_profile` were unreachable and every refusal named
  // request authority instead of the frozen/closed state that actually applied.
  'update_project',
  'update_project_profile',
  // Creating a NEW project is the first step of every new-project workflow. It
  // was advertised and implemented but had no chat grant at all (the project
  // spec was UPDATE-only and this membership was absent), so any request that
  // reached the model — i.e. every realistic multi-part request, since the
  // deterministic fast path only matches a bare sentence — was refused with
  // NO_MATCHING_GRANT. The resolver issues this grant ONLY when the project is
  // the object of an explicit create request, and the grant is single-use.
  'create_project',
  // Cost estimate -> Notebook (2026-11-07). `save_cost_estimate_to_notebook`
  // files ONE already-stored estimate version into its project's cost notebook.
  // It changes no estimate row, but it creates exactly one Notebook document
  // and the app resolves the estimate before inference. Without this membership
  // the chat grant could never match, so the advertised tool was unreachable
  // and Scenario 5 of the real-PM acceptance was refused with
  // NO_MATCHING_GRANT.
  'save_cost_estimate_to_notebook',
]);

/**
 * Argument keys that are pure TARGET or PROJECT identification — read to locate
 * the row/project and never written by a mapped single-record update handler.
 * The BASE set is universal; the per-family additions are the lookup aliases of
 * one register's resolver, which that register's update handler does NOT write.
 * A granted update must tolerate these (the model names the row it was told
 * about) while refusing every other key.
 *
 * This is deliberately NOT a blanket exemption: `title` is absent because on
 * `update_task`/`update_note` it is a rename (a real persisted field), and an
 * alias is scoped to the one register whose handler proves it non-mutating —
 * `subject` is a selector for the RFI register only, never for a task.
 */
const GRANT_SELECTOR_BASE: ReadonlySet<string> = new Set([
  'id',
  'targetId',
  'targetName',
  'projectId', // already forced to equal the authority binding (PROJECT_MISMATCH)
  '_projectName',
]);
const GRANT_SELECTOR_BY_FAMILY: Readonly<Record<string, readonly string[]>> = {
  // `update_rfi`'s lookupKeys — it writes status/response/costImpact/costNote/
  // responseDue/priority only, none of these.
  rfi: ['rfiNo', 'rfiNumber', 'subject'],
  task: ['_needsTaskLookup', '_needsProjectLookup'],
  // `update_risk`'s accepted id aliases.
  risk: ['risk_id', 'riskId'],
  // `update_deliverable`'s reference lookup. `title` is deliberately NOT here:
  // it is a rename when an id is present, and is tolerated separately below only
  // when it is provably the lookup.
  deliverable: ['code'],
  // `watch_for_event`'s target selector. The handler resolves exactly this key,
  // and it is not persisted as a field of the commitment row.
  watch_for_event: ['entityName'],
};

function isGrantSelectorKey(family: string, key: string): boolean {
  if (GRANT_SELECTOR_BASE.has(key)) return true;
  const extra = GRANT_SELECTOR_BY_FAMILY[family];
  return extra ? extra.includes(key) : false;
}

/**
 * Does ONE grant cover ONE call? Requires operation AND family agreement, the
 * tool's single-record semantics, the project binding, the exact resolved target
 * (when the grant binds one), the permitted FIELDS, and — when the grant
 * constrains a field's value — that the call supplies that value. An unrelated
 * register, kind, row, field or value never matches.
 */
function grantMatches(
  grant: ResolvedWriteGrant,
  tool: string,
  args: Record<string, any> | undefined,
  projectBinding?: string,
  projectBindingName?: string
): boolean {
  // A BATCH grant (2026-11-06) is checked FIRST: it authorises one bounded
  // call, never a per-row tool, and must not be reachable through the
  // single-record rules below.
  if (grant.cardinality === 'batch') {
    const batch = grant.batch;
    if (!batch || batch.tool !== tool) return false;
    if (grant.operation !== mutationOperationOf(tool)) return false;
    // The batch tool is fixed by the grant. `create_tasks` derives the `task`
    // family; `apply_workflow_proposals` is a coordinator whose own group key is
    // not a register, so the SET's register is what the grant was minted for.
    if (tool === 'create_tasks' && grant.family !== 'task') return false;
    if (tool === 'apply_workflow_proposals' && grant.register !== 'task') return false;
    const batchProject = projectArgOf(args);
    if (projectBinding && !matchesProjectBinding(batchProject, projectBinding, projectBindingName)) {
      return false;
    }
    if (tool === 'create_tasks') {
      const tasks = args?.tasks;
      if (!Array.isArray(tasks) || tasks.length === 0) return false;
      if (tasks.length > batch.maxItems) return false;
    }
    // An approved proposal set: the call may name ONLY the reviewed set and its
    // app-resolved items — not a subset the model selected, not a wider one.
    if (batch.setId !== undefined || batch.itemIds !== undefined) {
      if (String(args?.setId ?? '') !== String(batch.setId ?? '')) return false;
      const boundIds = (batch.itemIds ?? []).map(String);
      const callIds = Array.isArray(args?.itemIds) ? args.itemIds.map((v: unknown) => String(v)) : [];
      if (callIds.length === 0 || callIds.length !== boundIds.length) return false;
      const remaining = new Set(boundIds);
      for (const id of callIds) {
        if (!remaining.delete(id)) return false;
      }
      if (remaining.size !== 0) return false;
    }
    return true;
  }

  // The tool must be a proven single-record operation. This is what stops a
  // single-target grant from matching `update_tasks`, whose `updates[]` array
  // mutates rows the top-level `id` never named.
  if (!CHAT_SINGLE_RECORD_TOOLS.has(tool)) return false;
  const family = mutationFamilyOf(tool);
  const operation = mutationOperationOf(tool);
  if (grant.operation !== operation) return false;
  // A `project` grant covers BOTH project-container tools: `update_project`
  // derives family `project`, while `update_project_profile` derives
  // `project_profile` (there is no writable `project_` verb to strip). They are
  // one authority decision — the same project row, the same handler-level
  // lifecycle and turn-authority checks — so accepting the sibling family is
  // not a widening beyond what the single grant already authorises.
  const familyMatches =
    grant.family === family ||
    grant.family === tool ||
    (grant.register === 'project' && family === 'project_profile');
  if (!familyMatches) return false;
  // A grant bound to a project cannot authorise a call that names another.
  const callProject = projectArgOf(args);
  if (projectBinding && !matchesProjectBinding(callProject, projectBinding, projectBindingName)) {
    return false;
  }
  // update/delete bind to ONE resolved existing row: the call must carry exactly
  // that id, OR — for a grant the application resolved by NAME (an artifact the
  // user named) — the app-owned title the grant carries. A call that names NO
  // target, a different id, or a name the grant does not know is not the
  // authorised change — the model may not substitute another entity.
  if (grant.exactTargetId) {
    const callId = callTargetId(args);
    const callName = callTargetName(args, family);
    if (callId) {
      if (callId !== grant.exactTargetId) {
        // A NON-UUID value in an `id` field is a NAME in this codebase — the
        // register handlers resolve it that way (`RFI-004`, `AF-102`, the exact
        // subject). Accept it only when it matches an app-resolved alias; a
        // different UUID is never a name and is still refused outright.
        const asName = !looksLikeUuid(callId) && grantNameMatches(callId, grant, family);
        if (!asName) return false;
      }
    } else {
      // No id: the ONLY name that can stand in is the app-resolved row's own
      // reference/title (and its aliases), bound on the grant. A name-only call
      // with no bound name (every register grant) is refused exactly as before.
      if (!callName || !grantNameMatches(callName, grant, family)) return false;
    }
    // A call that supplies BOTH must have them agree: a contradictory id/name
    // pair is refused, never resolved in the model's favour. Only a grant that
    // actually BINDS a name can judge the name — an id-bound register grant has
    // no app-resolved alias, and a `targetName` the model adds beside the
    // correct id is a selector, not a second target (unchanged behaviour).
    if (
      callId &&
      callName &&
      ((grant.targetName && grant.targetName.trim()) || (grant.targetAliases?.length ?? 0) > 0) &&
      !grantNameMatches(callName, grant, family)
    ) {
      return false;
    }
  } else if (family === 'mission' && grant.targetName) {
    // A Mission grant resolved from a REFERENCE has no canonical id yet (the
    // handler resolves it strictly inside the project). The model must still
    // echo the target the user typed — it may not substitute another row.
    const callName = callTargetName(args, family);
    if (!callName || !grantNameMatches(callName, grant, family)) return false;
  }
  // Field-level authority: a grant that names the permitted fields may not be
  // satisfied by a call that ALSO writes a field outside them. Every effective
  // writable key the call supplies (any key that is not a proven target/project
  // selector) must be in `allowedFields`. A correctly authorised field cannot
  // launder an unauthorised sibling, and a nested argument object is refused the
  // same as a scalar one — the check is on the key, whatever its shape.
  if (grant.allowedFields) {
    const allowed = new Set(grant.allowedFields);
    for (const key of Object.keys(args ?? {})) {
      if (args?.[key] === undefined) continue;
      if (isGrantSelectorKey(family, key)) continue;
      // `update_deliverable` treats `title` as its LOOKUP when the call carries
      // no id/targetName/code (`pickUpdateReference`). Tolerate it in exactly
      // that case, and only when it repeats an app-resolved alias — otherwise a
      // rename could ride along beside the authorised status.
      if (
        family === 'deliverable' &&
        key === 'title' &&
        !callTargetId(args) &&
        !args?.targetName &&
        !args?.code &&
        typeof args.title === 'string' &&
        grantNameMatches(args.title, grant, family)
      ) {
        continue;
      }
      if (!allowed.has(key)) return false;
    }
  }
  // A chat-created watch is a NOTIFICATION watch. The user asked to be told;
  // `run_skill` runs a different consequence when the event fires, and is
  // outside that request. An OMITTED action is the handler's own `notify`
  // default, so only an explicitly different value is refused. This is bound to
  // the family, not to a stored row: a grant for anything else is unaffected.
  if (family === 'watch_for_event') {
    const action = args?.action;
    if (action !== undefined && action !== null && normaliseGrantValue(action) !== 'notify') {
      return false;
    }
  }
  // A field/value constraint ("close" ⇒ status = closed) must be honoured by the
  // call. A constrained write that omits the field is not the requested change.
  if (grant.allowedValues) {
    for (const [field, allowed] of grant.allowedValues) {
      const raw = args?.[field];
      if (raw === undefined || raw === null) return false;
      const value = normaliseGrantValue(raw);
      if (!allowed.some((a) => normaliseGrantValue(a) === value)) return false;
    }
  }
  return true;
}

type GrantLookup =
  | { status: 'ok'; index: number }
  | { status: 'none' }
  | { status: 'replay' };

/**
 * Find the grant covering a call. `consumed[i]` (when supplied) marks a
 * single-use grant already spent: it is skipped, so a second matching call
 * either finds another unused grant of the same shape or is refused as REPLAY.
 */
function findGrantIndex(
  grants: readonly ResolvedWriteGrant[],
  tool: string,
  args: Record<string, any> | undefined,
  projectBinding?: string,
  consumed?: readonly boolean[],
  projectBindingName?: string
): GrantLookup {
  let sawMatch = false;
  for (let i = 0; i < grants.length; i++) {
    if (!grantMatches(grants[i], tool, args, projectBinding, projectBindingName)) continue;
    sawMatch = true;
    if (consumed && consumed[i]) continue;
    return { status: 'ok', index: i };
  }
  return sawMatch ? { status: 'replay' } : { status: 'none' };
}

/**
 * Pure, read-only grant matching (used by the guard tests). A `cardinality:
 * 'single'` grant is not exempt here — the runtime consumption check lives in
 * `authorizeMutation`, which distinguishes "never covered" (NO_MATCHING_GRANT)
 * from "already used" (REPLAY).
 */
export function matchGrant(
  grants: readonly ResolvedWriteGrant[],
  tool: string,
  args: Record<string, any> | undefined,
  projectBinding?: string,
  projectBindingName?: string
): GrantMatch {
  return findGrantIndex(grants, tool, args, projectBinding, undefined, projectBindingName)
    .status === 'ok'
    ? { ok: true }
    : { ok: false, reason: GRANT_MISS_REASON };
}

// ── The central gate ─────────────────────────────────────────────────────────

function refuse(rule: MutationAuthRule, reason: string): MutationAuthorizationResult {
  return { allowed: false, rule, reason };
}

/**
 * The ONE mutation authorization check. Called by `toolExecutor._execute`
 * immediately before the existing `checkWriteAuthority` scope block.
 *
 * Reads the authority ONLY from `context.mutationAuthority` (trusted,
 * renderer-constructed). A `toolCall.args.origin` / `args.authority` /
 * `args.writeBasis` / `args.grant` is inert — there is no code path that
 * consults it.
 *
 * The one WRITE it performs is 2b-3C's project-identity resolution: for a
 * project-bound non-chat authority whose call omits `projectId`, it names the
 * BOUND project on the call (never the model's choice), so the downstream
 * handler resolves within the authority's own project. That can only narrow.
 */
export function authorizeMutation(
  toolCall: { name?: string; args?: Record<string, any> } | undefined,
  context: { mutationAuthority?: unknown; projectId?: string; projectScope?: ProjectScopeState } | undefined
): MutationAuthorizationResult {
  const tool = toolCall?.name;
  // Reads are never judged.
  if (!tool || !isWriteOperationName(tool)) return { allowed: true };

  const raw = context?.mutationAuthority;
  if (raw === undefined || raw === null) {
    return refuse('NO_AUTHORITY', 'no execution authority was established for this change');
  }
  if (!isTurnMutationAuthority(raw)) {
    // A present-but-forged/cloned/serialized authority is not merely "missing".
    return refuse('INVALID_AUTHORITY', 'the presented execution authority is not valid');
  }
  const state = stateOf(raw);
  if (!state) {
    return refuse('INVALID_AUTHORITY', 'the presented execution authority is not valid');
  }

  // A CHAT authority is minted for ONE conversation, in the project the app
  // established for that turn. Presenting it under a different turn project is
  // a cross-conversation reuse: the grant would write the authority's project
  // while the user is looking at another. The project ARGUMENT is checked below;
  // this is the context the turn actually runs in, so it fails closed.
  if (state.origin === 'chat' && state.projectBinding) {
    const turnProject = typeof context?.projectId === 'string' ? context.projectId.trim() : '';
    // The turn's OWN named target is authority evidence, exactly as it is when
    // the controller derives the binding. "While the frozen project is on
    // screen, update the ACTIVE project I named" has context.projectId=frozen
    // and binding=active; refusing that was the recorded N-01 false denial.
    // A mismatch remains a refusal when the request named no such project, so
    // an authority can never be reused to write a project the user is not
    // looking at and did not name.
    const namedProject =
      context?.projectScope?.kind === 'trusted' ? String(context.projectScope.projectId ?? '') : '';
    if (
      turnProject &&
      turnProject !== state.projectBinding &&
      namedProject !== state.projectBinding
    ) {
      return refuse(
        'PROJECT_MISMATCH',
        `this execution is authorised only in project ${state.projectBinding}`
      );
    }
  }

  // Project binding applies to every origin: a call naming a different project
  // is outside this authority. (Row-level identity is enforced downstream.)
  //
  // 2b-3C (P0-C) — the binding is also enforced when the call names NO project.
  // Before this, a project-bound NON-CHAT authority (the autonomous loop, a
  // playbook, the scaffold) whose model-produced call omitted `projectId` was
  // not checked at all: a register update resolved by id, or a project-container
  // write by id, then landed wherever the handler's own context-free resolution
  // pointed — the reported cross-project seam. The effective target's project
  // identity is now resolved HERE, before authorisation:
  //   • a project-CONTAINER write (`update_project`/…_profile/`delete_project`)
  //     addresses the project by `id`/`name`, not a `projectId` argument, so it
  //     must name the bound project by id (checked in the non-chat branch below,
  //     AFTER the scope check, so an out-of-scope tool still reports OUT_OF_SCOPE);
  //   • every other project-scoped row write is CONFINED to the binding by
  //     injecting it (also below), so its resolution cannot reach another project.
  if (state.projectBinding) {
    const callProject = projectArgOf(toolCall.args);
    if (
      !matchesProjectBinding(callProject, state.projectBinding, state.projectBindingName)
    ) {
      return refuse(
        'PROJECT_MISMATCH',
        `this execution is authorised only for project ${state.projectBinding}`
      );
    }
  }

  // A project-CONTAINER write addresses the project itself by `id`/`name`, not
  // by a `projectId` argument, so it needs its own identity check. It runs in
  // both origin branches: for a chat authority BEFORE a grant is reserved (a
  // refusal must not consume it), and for a trusted non-chat authority AFTER
  // the scope check (an out-of-scope tool still reports OUT_OF_SCOPE first).
  if (state.origin === 'chat') {
    if (state.projectBinding && isProjectContainerWrite(tool) && !containerIdentityMatches(
      tool,
      toolCall.args,
      state.projectBinding,
      state.projectBindingName
    )) {
      return refuse(
        'PROJECT_MISMATCH',
        `this execution is authorised only for project ${state.projectBinding}, and the write does not target it`
      );
    }
    const found = findGrantIndex(
      state.grants,
      tool,
      toolCall.args,
      state.projectBinding,
      state.grantConsumed,
      state.projectBindingName
    );
    if (found.status === 'none') return refuse('NO_MATCHING_GRANT', GRANT_MISS_REASON);
    if (found.status === 'replay') {
      return refuse('REPLAY', 'that single-use grant has already been used this turn');
    }
    // Reserve the matched grant. A single-cardinality grant is consumed by its
    // first APPLIED call; the reservation is released in `finalizeMutationAuthority`
    // if the handler changed nothing. The reservation is synchronous (before the
    // first `await`), so two concurrent calls cannot both claim the same grant.
    const grant = state.grants[found.index];
    if (grant.cardinality === 'single' || grant.cardinality === 'batch') {
      state.grantConsumed[found.index] = true;
      state.grantReservations.push(found.index);
    } else {
      state.grantReservations.push(-1);
    }
  } else {
    // Trusted non-chat origin: bounded by the scope it declared.
    const family = mutationFamilyOf(tool);
    if (!state.allowed.has(tool) && !state.allowed.has(family)) {
      return refuse('OUT_OF_SCOPE', 'that tool is outside this execution’s declared scope');
    }
    // Args binding (approved-proposal): the exact approved call, content-bound.
    if (state.boundArgs !== undefined) {
      if (canonicalJson(toolCall.args ?? {}) !== state.boundArgs) {
        return refuse('ARGS_MISMATCH', 'the arguments do not match the approved action');
      }
    }
    // The project-container identity check, AFTER the scope check so an
    // out-of-scope tool still reports OUT_OF_SCOPE rather than PROJECT_MISMATCH.
    if (state.projectBinding && isProjectContainerWrite(tool) && !containerIdentityMatches(
      tool,
      toolCall.args,
      state.projectBinding,
      state.projectBindingName
    )) {
      return refuse(
        'PROJECT_MISMATCH',
        `this execution is authorised only for project ${state.projectBinding}, and the write does not target it`
      );
    }
    // 2b-3C (P0-C) — resolve the effective target's project identity. A trusted
    // non-chat executor binds a project, but the model-produced call routinely
    // omits it (the loop's own update examples are `{id, status}`). Left
    // unstated, the handler resolved the row with no project constraint, so an
    // id borrowed from another project could be written. Naming the BOUND project
    // on the call can only NARROW — it is the authority's own project and can
    // never redirect to a different one — and it is applied AFTER the args-bound
    // check, so an already-approved (`boundArgs`) call is left exactly as
    // approved. Container writes are excluded: they address the project by `id`
    // and never carry a `projectId`, which is checked directly above.
    if (
      state.projectBinding &&
      // Inject only a REAL project id: the injected value is fed to the
      // handlers' own project resolution, which treats a non-UUID string as a
      // project NAME. A binding is always a canonical id in production (the
      // loop's managed project, a session's project, a proposal's project); a
      // non-UUID binding is a synthetic/test scope, where naming it as an id
      // could only mislead that resolution.
      looksLikeUuid(state.projectBinding) &&
      state.boundArgs === undefined &&
      isProjectScopedTool(tool) &&
      !isProjectContainerWrite(tool) &&
      !projectArgOf(toolCall.args)
    ) {
      if (toolCall.args && typeof toolCall.args === 'object') {
        toolCall.args.projectId = state.projectBinding;
      } else {
        (toolCall as { args?: Record<string, any> }).args = { projectId: state.projectBinding };
      }
    }
  }

  // One-shot / replay. The reservation is atomic within the synchronous gate
  // (it runs before the first `await` in `_execute`), so two concurrent calls
  // cannot both proceed. Consumption is finalised against the ACTUAL applied
  // outcome in `finalizeMutationAuthority`.
  if (state.oneShot) {
    if (state.consumed || state.reserved) {
      return refuse('REPLAY', 'this single-use authority has already been used');
    }
    state.reserved = true;
  }

  return { allowed: true };
}

/**
 * Finalise a one-shot reservation against the ACTUAL applied outcome, once the
 * handler has run. A write that did NOT apply releases the reservation (so a
 * genuine retry is allowed and no false success state is recorded); a write
 * that DID apply consumes it permanently (so a replay is refused).
 *
 * 2b-2 — the same contract applies to a chat authority's per-grant
 * reservations. `reservationDepth` (captured by `execute()` before the handler
 * ran) scopes the release to exactly the grants THIS execution reserved, so a
 * nested authorised call cannot release its caller's reservation.
 */
export function finalizeMutationAuthority(
  context: { mutationAuthority?: unknown } | undefined,
  applied: boolean,
  reservationDepth = 0
): void {
  const state = stateOf(context?.mutationAuthority);
  if (!state) return;
  if (state.oneShot && state.reserved) {
    state.reserved = false;
    if (applied) state.consumed = true;
  }
  while (state.grantReservations.length > reservationDepth) {
    const index = state.grantReservations.pop()!;
    if (index >= 0 && !applied) state.grantConsumed[index] = false;
  }
}

/**
 * The current per-grant reservation depth for an authority, captured by
 * `execute()` so `finalizeMutationAuthority` can scope its release correctly
 * even when a handler fans out into nested `execute()` calls.
 */
export function mutationReservationDepth(context: { mutationAuthority?: unknown } | undefined): number {
  const state = stateOf(context?.mutationAuthority);
  return state ? state.grantReservations.length : 0;
}

/**
 * The refusal the executor returns. Ends with the `wasApplied()` contract
 * sentence, like every other refusal in the resolution layer, so the action
 * log, the Telegram bridge and the claim check all read it as not-applied.
 */
export function mutationAuthorityRefusal(tool: string, reason: string): string {
  const detail = reason || 'no trusted execution authority covers it';
  return (
    `I did not run "${tool}" — ${detail}. ` +
    'A change is only made when the request or an approved application action authorises ' +
    'exactly that change. Nothing was changed.'
  );
}

// ── Testing surface (explicit, narrowly scoped) ──────────────────────────────

/**
 * The ORIGIN of a trusted authority, or `undefined` when the context carries
 * none. Read from the private state, never from the exposed object, so a forged
 * authority reports nothing and a present-but-invalid one cannot claim to be a
 * trusted origin. Used by the human-approval gate (3.79.30) to decide whether a
 * model-originated high-impact call needs a person's confirmation.
 */
export function mutationAuthorityOrigin(context: { mutationAuthority?: unknown } | undefined): MutationOrigin | undefined {
  return stateOf(context?.mutationAuthority)?.origin;
}

/** A read-only snapshot of the PRIVATE state, for the guard tests only. */
export function __authorityStateOf(authority: unknown): {
  origin: MutationOrigin;
  projectBinding?: string;
  grants: readonly ResolvedWriteGrant[];
  tools: string[];
  oneShot: boolean;
  consumed: boolean;
  reserved: boolean;
  grantConsumed: boolean[];
  grantReservations: number;
} | null {
  const state = stateOf(authority);
  if (!state) return null;
  return {
    origin: state.origin,
    projectBinding: state.projectBinding,
    grants: state.grants,
    tools: [...state.allowed],
    oneShot: state.oneShot,
    consumed: state.consumed,
    reserved: state.reserved,
    grantConsumed: [...state.grantConsumed],
    grantReservations: state.grantReservations.length,
  };
}
