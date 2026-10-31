/**
 * Human approval for high-impact Atlas operations (v3.79.30, Phase 0).
 *
 * The mutation-authority boundary (`atlasRuntime/mutationAuthority.ts`) decides
 * WHETHER a request authorises a change. It answers "did the user ask for
 * this?" — and for a destructive or externally-visible operation that is not
 * enough. An explicitly worded request is exactly what a model can be talked
 * into, and a delete / publish / filesystem removal must additionally be
 * confirmed by a person who is shown the resolved target and what will happen
 * to it.
 *
 * This module is the ONE policy for that second question:
 *
 *   model-originated call  →  requires human approval?
 *                          →  which consequences must be shown?
 *                          →  a request bound to tool + canonical args
 *                          →  a non-forgeable, single-use execution grant
 *
 * Design constraints, each load-bearing:
 *
 *   • A gated operation is NOT executed on the model's call. The executor
 *     returns `requiresApproval` with an approval id and changes nothing.
 *   • The approval is bound to the TOOL and the NORMALIZED ARGUMENTS. Approving
 *     one call cannot authorise another, and re-running an approval with
 *     different arguments is refused — the grant carries the exact args.
 *   • There is no blanket approval. A grant is one-shot: consumed by the first
 *     authorised execution, whatever its outcome, so a double click or a
 *     replayed request cannot run twice.
 *   • It applies to MODEL-originated calls (`chat`, `autonomous`). The app's
 *     own deterministic paths — a user clicking Delete in the UI, a proposal
 *     the user already approved, the dev seeder — are not "Atlas proposing an
 *     action"; they either have their own human step or no model in the loop.
 *     The interactive chat delete path is deliberately moved ONTO this gate
 *     (see `agentController`), so chat no longer has a weaker text-only "yes".
 *
 * Pure except for the private WeakSet/WeakMap that makes a grant non-forgeable,
 * exactly like `mutationAuthority`.
 */

import type { MutationOrigin } from './atlasRuntime/mutationAuthority';
import { APPROVAL_REQUIRED_TOOLS } from './autonomousAgent/types';
import { isWriteOperationName } from './writePredicate';

// ── The gated set ─────────────────────────────────────────────────────────────

/**
 * Every tool whose effect cannot be undone by editing a field back, or which
 * leaves the application (a file on disk, a formal publication).
 *
 * Deliberately NAME-BASED plus one argument condition (`sync_calendar` is a
 * read-only preview by default and only writes on `preview: false`), so a new
 * `delete_*` is gated the day it is added rather than the day someone notices.
 *
 * Deliberate exclusions, with the reason:
 *   • `generate_document` / `export_project_document` /
 *     `generate_stakeholder_report` write a file the USER chooses in a native
 *     Save dialog — that dialog is the human step, and the user sees the file
 *     name and destination before anything is written. Adding a card in front
 *     of it would be a second confirmation of the same act.
 *   • `send_telegram_message` is Atlas's own outbound channel, already gated by
 *     `alertQuality` + presence + `repeatGuard`; it is how Atlas TELLS the user
 *     something, and requiring approval for it would silence the very channel
 *     this card is delivered through.
 */
export const GATED_APPROVAL_TOOLS: ReadonlySet<string> = new Set([
  // Destructive register/file operations.
  'folder_delete',
  // Durable filesystem writes inside the project's attached folder. A create
  // directory is included: it is a durable filesystem effect the user did not
  // see, and an accidentally created tree is easy to leave behind.
  'folder_write_file',
  'folder_create_directory',
  // A formal publication: renders a document and files it in the project
  // library. It is the one artifact operation with an external, permanent
  // artefact, and a second publication of the same revision must never be an
  // accident.
  'publish_artifact',
]);

/**
 * The gated tools whose authority is the HUMAN step itself.
 *
 * Folder operations address a filesystem path, not a register row, so the
 * chat write-authority resolver has no row to bind and returns no grant. The
 * central mutation gate therefore refused the call before the human approval
 * gate could ever be reached — the approval gate existed, was advertised, and
 * was unreachable from chat. These tools reach the gate directly, and the
 * approved call is executed through `approved-proposal` system authority. The
 * card shows the exact path and consequence; nothing runs without the click.
 *
 * Deliberately NOT extended to `delete_*`: a register delete still requires the
 * app-resolved row grant, so a model cannot raise an approval card for a row the
 * user did not name.
 */
export const FILESYSTEM_APPROVAL_TOOLS: ReadonlySet<string> = new Set([
  'folder_delete',
  'folder_write_file',
  'folder_create_directory',
]);


/** Tools gated by NAME pattern (`delete_*`), resolved at call time. */
const GATED_NAME_PREFIXES: readonly string[] = ['delete_'];

/** Argument condition: `sync_calendar` writes only when it is not a preview. */
function syncCalendarWrites(args: Record<string, unknown> | undefined): boolean {
  return args?.preview === false;
}

/**
 * Does THIS call need a separate human approval?
 *
 * `sync_calendar` is the only conditional member: its contract is preview-first
 * (`preview` defaults to true) and a preview changes nothing, so requiring
 * approval for it would train the user to click through the card on the one
 * call that is safe.
 */
export function requiresHumanApproval(
  toolName: string,
  args?: Record<string, unknown>
): boolean {
  const name = String(toolName ?? '');
  if (!name) return false;
  if (name === 'sync_calendar') return syncCalendarWrites(args);
  if (GATED_APPROVAL_TOOLS.has(name)) return true;
  return GATED_NAME_PREFIXES.some((prefix) => name.startsWith(prefix));
}

/**
 * Which origins a gated call may arrive from and still need approval.
 *
 * Everything else is the application acting on its own established authority.
 * An `approved-proposal` execution is the app re-running an action the user
 * already approved through a proposal card, so it is exempt by construction —
 * and the approval-execution path below presents its own grant, which is what
 * the executor actually checks.
 */
export function originRequiresHumanApproval(origin: MutationOrigin | undefined): boolean {
  return (
    origin === 'chat' ||
    origin === 'autonomous' ||
    // A Playbook step is model-originated work the user may have started hours
    // ago (or, once the quarantine is lifted, automatic work they never saw).
    // Treated exactly like autonomous work, with the stricter every-write policy
    // below. Added in v3.79.36.
    origin === 'playbook' ||
    origin === 'workflow-rule'
  );
}

/**
 * The approval requirement for a call from a SPECIFIC origin.
 *
 * The high-impact set (`requiresHumanApproval`) applies to every origin above.
 * A PLAYBOOK origin is narrower in trust than interactive chat: it is queued
 * or unattended work, so EVERY write it performs needs the one durable card.
 * `requiresBoundHumanApproval` (the card + execution predicate) mirrors that
 * for every write, so a create/update/delete that is not on the loop's
 * shortlist cannot slip through.
 *
 * Deliberately scoped to `playbook`: widening it to every origin would put a
 * second card in front of the loop's already-gated creates and interactive
 * task/note updates.
 */
/**
 * The set of actions whose approval card MUST be treated as a bound, one-shot
 * authorization: every WRITE, plus the high-impact set.
 *
 * `executeApprovedAction` and `ApprovalCard` both use THIS predicate. Widening
 * only the executor (as v3.79.36 first did) produced a card for a Playbook
 * register create that was still editable and still outside the
 * fingerprint/replay guard — a card that was not the one-shot authorization it
 * appeared to be. One predicate, both consumers.
 */
function isPreviewSync(toolName: string, args: Record<string, unknown> | undefined): boolean {
  // `sync_calendar` previews change nothing; only `preview: false` writes.
  return String(toolName ?? '') === 'sync_calendar' && args?.preview !== false;
}

export function requiresBoundHumanApproval(
  toolName: string,
  args: Record<string, unknown> | undefined,
): boolean {
  if (isPreviewSync(toolName, args)) return false;
  return (
    requiresHumanApproval(toolName, args) ||
    APPROVAL_REQUIRED_TOOLS.has(String(toolName ?? '')) ||
    // Every write is bound. A Playbook register CREATE that is not on the
    // loop's shortlist (create_interface, create_deliverable, create_contact,
    // add_bidder, apply_workflow_proposals, analyze_and_create_tasks, …) was
    // the gap the second security review found; deriving from the ONE write
    // predicate means a new write tool is covered the day it exists.
    isWriteOperationName(String(toolName ?? ''))
  );
}

export function requiresHumanApprovalForOrigin(
  toolName: string,
  args: Record<string, unknown> | undefined,
  origin: MutationOrigin | undefined,
): boolean {
  if (isPreviewSync(toolName, args)) return false;
  if (requiresHumanApproval(toolName, args)) return true;
  // A Playbook is an unattended/queued writer: EVERY write it performs needs
  // the one durable, argument-bound, one-shot card. The parent Atlas chat
  // keeps its existing narrower policy for interactive writes.
  if (origin === 'playbook') return isWriteOperationName(String(toolName ?? ''));
  return false;
}

// ── Canonical binding ─────────────────────────────────────────────────────────

/**
 * Stable JSON (object keys sorted) so two calls with the same arguments — in
 * any key order — produce the same fingerprint. Deliberately NOT a hand-rolled
 * recursive walk (the repository's `noSelfRecursiveHelpers` guard bans the
 * self-recursive shape, and `JSON.stringify`'s replacer does the job).
 */
export function canonicalArgs(value: unknown): string {
  try {
    return (
      JSON.stringify(value ?? {}, (_key, v) => {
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

/** The approval binding: one tool plus exactly these arguments. */
export function approvalFingerprint(
  toolName: string,
  args?: Record<string, unknown>
): string {
  return `${String(toolName ?? '')}|${canonicalArgs(args)}`;
}

// ── The proposed action, for the card ────────────────────────────────────────

export interface ApprovalDescription {
  /** What the user is being asked to allow, in their language. */
  action: string;
  /** The affected record / document / path, when the application resolved it. */
  target: string;
  /** The irreversible or external consequence. */
  consequences: string;
  /** True when arguments were provided that a value preview cannot show. */
  hasPayload?: boolean;
}

/**
 * The app-computed numbers behind a calendar sync approval. The card must show
 * what is actually proposed — which project, how many eligible meetings, and
 * how many are excluded — rather than "the Outlook window named in the request".
 */
export interface SyncApprovalSummary {
  projectName: string;
  eligibleCount: number;
  blockedCount: number;
  /** Exclusions caused by the destination project's write authority. */
  blockedAuthorityCount?: number;
  /** Exclusions caused by an unverified Outlook occurrence identity. */
  blockedIdentityCount?: number;
  /** Why the excluded meetings cannot be written (empty when none are). */
  blockedReason?: string;
  alreadyCount: number;
  windowLabel: string;
}

/**
 * Describe a gated call honestly.
 *
 * `resolved` is an app-resolved target label (the delete registry's own label,
 * an artifact's title, …). When it is absent the description says what the call
 * NAMES — it never implies the row was verified, because this function is also
 * used before the target exists (a legacy request restored from SQLite).
 */
export function describeApproval(
  toolName: string,
  args: Record<string, unknown> | undefined,
  resolved?: { label?: string; projectId?: string; projectName?: string },
  sync?: SyncApprovalSummary
): ApprovalDescription {
  const a = (args ?? {}) as Record<string, any>;
  const named =
    a.targetName ?? a.title ?? a.subject ?? a.name ?? a.path ?? a.filePath ??
    a.artifactId ?? a.rfiNo ?? a.coNumber ?? a.submittalNumber ?? a.packageNo ??
    a.id ?? '';
  const target = resolved?.label || String(named || '(unspecified)');
  const project = resolved?.projectName || a._projectName || a.projectName || '';

  if (toolName === 'folder_delete') {
    return {
      action: 'delete a folder and everything inside it',
      target: String(a.path ?? target),
      consequences:
        'The folder and every file in it are removed from disk. This cannot be undone from the app.',
    };
  }
  if (toolName === 'folder_write_file') {
    const content = typeof a.content === 'string' ? a.content : '';
    return {
      action: 'write a file to the project folder',
      target: String(a.path ?? target),
      consequences:
        'The file at this path is created or replaced with the content Atlas prepared. Any previous content at that path is overwritten.',
      hasPayload: content.length > 0,
    };
  }
  if (toolName === 'folder_create_directory') {
    return {
      action: 'create a directory in the project folder',
      target: String(a.path ?? target),
      consequences: 'A new directory is created on disk inside the project folder.',
    };
  }
  if (toolName === 'publish_artifact') {
    return {
      action: 'publish the document as a formal Verkís document',
      target,
      consequences:
        'A document is rendered and filed in the project document library as a numbered publication. The revision it was made from is then immutable, and the file stays on the project record.',
    };
  }
  if (toolName === 'sync_calendar') {
    if (sync) {
      // The two exclusion causes are different facts. Naming one as the other is
      // how an unverified occurrence reads as a frozen project.
      const causes = [
        sync.blockedAuthorityCount
          ? `${sync.blockedAuthorityCount} because the project is not open for Atlas writes`
          : '',
        sync.blockedIdentityCount
          ? `${sync.blockedIdentityCount} because the Outlook occurrence identity could not be verified`
          : '',
      ].filter(Boolean);
      const excluded =
        sync.blockedCount > 0
          ? ` ${sync.blockedCount} meeting(s) are excluded${
              causes.length
                ? `: ${causes.join('; ')}`
                : `: ${sync.blockedReason || 'the destination is not open for Atlas writes'}`
            }.`
          : '';
      return {
        action: `create ${sync.eligibleCount} calendar entr${sync.eligibleCount === 1 ? 'y' : 'ies'} from Outlook`,
        target: `project ${sync.projectName || resolved?.projectId || '(the named project)'}`,
        consequences:
          `${sync.eligibleCount} eligible meeting(s) in ${sync.windowLabel} are created as new Dagatal entries ` +
          `(${sync.alreadyCount} already in Dagatal).${excluded} This approval covers this ONE project and ` +
          `exactly these reviewed meetings — a meeting that appears later is NOT created without a new review. ` +
          'It writes new rows; it does not change Outlook.',
      };
    }
    return {
      action: 'create calendar entries from Outlook',
      target: project ? `project ${project}` : 'the named project',
      consequences:
        'Only the missing meetings of the named project are created as new Dagatal entries. This writes new rows; ' +
        'it does not change Outlook. A confirmed sync must name ONE project.',
    };
  }
  if (toolName.startsWith('delete_')) {
    const entity = toolName.replace(/^delete_/, '').replace(/_/g, ' ');
    return {
      action: `delete this ${entity}`,
      target: project ? `${target} (project: ${project})` : target,
      consequences:
        'The record is removed from the database. It is not in the app afterwards, and depending on the register its history is removed with it.',
    };
  }
  return {
    action: toolName.replace(/_/g, ' '),
    target,
    consequences: 'This operation changes persistent data.',
  };
}

// ── The non-forgeable, single-use execution grant ─────────────────────────────

/**
 * Compile-time brand only; runtime validity is the private `WeakSet`, exactly
 * like `TurnMutationAuthority`. A plain object, a spread copy, a structured
 * clone or a JSON round-trip is never valid.
 */
declare const kHumanApprovalGrant: unique symbol;

export interface HumanApprovalGrant {
  readonly [kHumanApprovalGrant]: true;
  readonly approvalId: string;
  readonly toolName: string;
  readonly fingerprint: string;
  readonly approvedAt: number;
}

interface GrantState {
  toolName: string;
  fingerprint: string;
  consumed: boolean;
}

const GRANTS: WeakSet<object> = new WeakSet();
const GRANT_STATE: WeakMap<object, GrantState> = new WeakMap();

export function isHumanApprovalGrant(value: unknown): value is HumanApprovalGrant {
  return typeof value === 'object' && value !== null && GRANTS.has(value as object);
}

/**
 * Mint the grant for ONE approved execution. Called only by the app's approval
 * execution path (`autonomousAgent/executionLayer.executeApprovedAction`), never
 * from a tool call or a model-supplied argument.
 */
export function createHumanApprovalGrant(params: {
  approvalId: string;
  toolName: string;
  args?: Record<string, unknown>;
}): HumanApprovalGrant {
  const approvalId = String(params.approvalId ?? '').trim();
  if (!approvalId) throw new Error('createHumanApprovalGrant requires an approval id');
  const toolName = String(params.toolName ?? '').trim();
  if (!toolName) throw new Error('createHumanApprovalGrant requires a tool name');
  const fingerprint = approvalFingerprint(toolName, params.args);
  const grant = Object.freeze({
    approvalId,
    toolName,
    fingerprint,
    approvedAt: Date.now(),
  }) as unknown as HumanApprovalGrant;
  GRANTS.add(grant as object);
  GRANT_STATE.set(grant as object, { toolName, fingerprint, consumed: false });
  return grant;
}

/**
 * Does this grant authorise THIS call — and consume it atomically?
 *
 * The check and the consumption happen synchronously before the handler's first
 * `await`, so two concurrent calls can never both be authorised by one approval.
 * A mismatch (different tool, different args) does NOT consume the grant: it was
 * not the approved action.
 */
export function consumeHumanApprovalGrant(
  grant: unknown,
  toolName: string,
  args?: Record<string, unknown>
): boolean {
  if (!isHumanApprovalGrant(grant)) return false;
  const state = GRANT_STATE.get(grant as object);
  if (!state || state.consumed) return false;
  if (state.toolName !== String(toolName ?? '')) return false;
  if (state.fingerprint !== approvalFingerprint(toolName, args)) return false;
  state.consumed = true;
  return true;
}

/** Test/inspection surface — reports whether a grant is still usable. */
export function __humanApprovalGrantState(grant: unknown): {
  toolName: string;
  fingerprint: string;
  consumed: boolean;
} | null {
  if (!isHumanApprovalGrant(grant)) return null;
  const state = GRANT_STATE.get(grant as object);
  return state ? { ...state } : null;
}
