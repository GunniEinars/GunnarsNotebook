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
 *   • every chat-origin turn declares an authority with EMPTY grants, so every
 *     chat-origin write REFUSES (intentional, development-only — 2b-2 adds
 *     `resolveChatAuthority`);
 *   • each trusted non-chat subsystem declares its OWN bounded authority;
 *   • a mutation with no authority, or with a forged/cloned/serialized one,
 *     REFUSES;
 *   • an unknown/undescriptored mutator is still gated because the gate keys on
 *     `isWriteOperationName`, never on a descriptor being present.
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
  /** create/update by name before resolution (matched against args). */
  targetName?: string;
  /** Field-level restriction (2c). Absent = the register's normal field set. */
  allowedFields?: readonly string[];
  /** field -> the ONLY permitted values (2c status reports). */
  allowedValues?: ReadonlyMap<string, readonly string[]>;
  cardinality: 'single' | 'unbounded';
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
  grants: readonly ResolvedWriteGrant[];
  /** Exact tool names AND family keys this authority may touch. */
  allowed: ReadonlySet<string>;
  oneShot: boolean;
  /** Canonical JSON of the exact approved args, when the authority is content-bound. */
  boundArgs?: string;
  consumed: boolean;
  reserved: boolean;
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
  return Object.freeze(grant);
}

interface CreateAuthorityParams {
  origin: MutationOrigin;
  turnId?: string;
  projectBinding?: string;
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
    grants: Object.freeze(grants),
    allowed: frozenAllowed,
    oneShot: params.oneShot === true,
    boundArgs: params.boundArgs === undefined ? undefined : canonicalJson(params.boundArgs),
    consumed: false,
    reserved: false,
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
  grants?: readonly ResolvedWriteGrant[];
} = {}): TurnMutationAuthority {
  return buildAuthority({
    origin: 'chat',
    turnId: params.turnId,
    projectBinding: params.projectBinding,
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

// ── Grant matching (chat-origin) ──────────────────────────────────────────────

interface GrantMatch {
  ok: boolean;
  reason?: string;
}

/**
 * Match ONE call against the authority's grants. Requires operation AND family
 * agreement AND the target binding; an unrelated register, kind or row never
 * matches. `grants` is the PRIVATE frozen copy, not the exposed array.
 */
export function matchGrant(
  grants: readonly ResolvedWriteGrant[],
  tool: string,
  args: Record<string, any> | undefined,
  projectBinding?: string
): GrantMatch {
  const family = mutationFamilyOf(tool);
  const operation = mutationOperationOf(tool);
  const callId = callTargetId(args);
  const callProject = projectArgOf(args);

  for (const grant of grants) {
    if (grant.operation !== operation) continue;
    if (grant.family !== family && grant.family !== tool) continue;
    // A grant bound to a project cannot authorise a call that names another.
    if (projectBinding && callProject && callProject !== projectBinding) continue;
    // update/delete bind to ONE resolved existing row: a call that names a
    // DIFFERENT id than the resolved target is not the authorised change. (A
    // call that names NO id still passes here; `namedTargets` + target
    // resolution enforce identity downstream.)
    if (grant.exactTargetId && callId && callId !== grant.exactTargetId) continue;
    return { ok: true };
  }
  return { ok: false, reason: "that change is not covered by the request's authority" };
}

// ── The central gate ─────────────────────────────────────────────────────────

function refuse(rule: MutationAuthRule, reason: string): MutationAuthorizationResult {
  return { allowed: false, rule, reason };
}

/**
 * The ONE mutation authorization check. Called by `toolExecutor._execute`
 * immediately before the existing `checkWriteAuthority` scope block.
 *
 * Reads only `context.mutationAuthority` (trusted, renderer-constructed). A
 * `toolCall.args.origin` / `args.authority` / `args.writeBasis` / `args.grant`
 * is inert — there is no code path that consults it.
 */
export function authorizeMutation(
  toolCall: { name?: string; args?: Record<string, any> } | undefined,
  context: { mutationAuthority?: unknown } | undefined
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

  // Project binding applies to every origin: a call naming a different project
  // is outside this authority. (Row-level identity is enforced downstream.)
  if (state.projectBinding) {
    const callProject = projectArgOf(toolCall.args);
    if (callProject && callProject !== state.projectBinding) {
      return refuse(
        'PROJECT_MISMATCH',
        `this execution is authorised only for project ${state.projectBinding}`
      );
    }
  }

  if (state.origin === 'chat') {
    const match = matchGrant(state.grants, tool, toolCall.args, state.projectBinding);
    if (!match.ok) return refuse('NO_MATCHING_GRANT', match.reason ?? 'no matching grant');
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
 */
export function finalizeMutationAuthority(
  context: { mutationAuthority?: unknown } | undefined,
  applied: boolean
): void {
  const state = stateOf(context?.mutationAuthority);
  if (!state || !state.oneShot || !state.reserved) return;
  state.reserved = false;
  if (applied) state.consumed = true;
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

/** A read-only snapshot of the PRIVATE state, for the guard tests only. */
export function __authorityStateOf(authority: unknown): {
  origin: MutationOrigin;
  projectBinding?: string;
  grants: readonly ResolvedWriteGrant[];
  tools: string[];
  oneShot: boolean;
  consumed: boolean;
  reserved: boolean;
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
  };
}
