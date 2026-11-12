/**
 * Typed IPC facade — the SAFE way to call Tauri commands.
 *
 * WHY THIS EXISTS
 * ---------------
 * `tauriAdapter.invoke()` decides how to wrap arguments by *string-matching the
 * command name* (`_create` → `{ data }`, `_update` → `{ id, data }`, …). Because
 * call payloads are typed `any`, getting the shape wrong fails **only at runtime**
 * and is invisible to the compiler — and is often swallowed by a `.catch()`.
 * That heuristic has caused a string of silent bugs (e.g. flat update payloads
 * losing their `data` wrapper, `rule_create` needing a `rule` arg, a wrong
 * `project_brief:get` channel).
 *
 * This module is the single, typed entry point for the entity CRUD commands.
 * Each function constructs the exact arg shape the Rust command expects, so a
 * caller cannot get it wrong. Internally it still routes through `tauriAdapter`
 * (so behaviour for the established shapes is identical) — the value is that the
 * shaping now lives in ONE audited place with types, instead of at 200+ call sites.
 *
 * PREFER `ipc.*` over `tauriAdapter.invoke(...)` for all new code.
 *
 * Convention (matches the Rust command signatures):
 *   - create:  Rust `fn x_create(data)`        → invoke(ch, { data })
 *   - update:  Rust `fn x_update(id, data)`    → invoke(ch, { id, data })
 *   - get:     Rust `fn x_get(id)`             → invoke(ch, { id })
 *   - delete:  Rust `fn x_delete(id)`          → invoke(ch, { id })
 *   - list:    Rust `fn x_list(project_id?)`   → invoke(ch, { projectId })  (adapter maps → project_id)
 */

import { tauriAdapter } from './tauriAdapter';
import type { Project, Task, Note, Rfi, ProjectRisk, ChangeOrder, ProjectSubmittal, Transmittal, ProjectContact, KnowledgeBase, EmailIntel, AtlasMemory, MeetingMinutes, ProcurementPackage, ProcurementBidder, CoordinationMilestone, CoordinationInterface, CoordinationReadiness, ScheduledIntent, EntityLink, AtlasActivity, AtlasActionProposal, AIModelPerformance, Communication, CommunicationUpsertResult, AssistantOpenLoop, AssistantAlias, VisionAssetView, VisionRevisionView, MeetingProposalPage, MeetingProposalUpsertResult, MeetingProposalReconcileResult, MeetingProposalOutcome, MeetingProposalRecoveryResult } from './bindings';
import type { AttachmentReadWire } from './attachments/types';
import type { ProjectMemoryAssertion } from './assertions/types';

type Dict = Record<string, unknown>;

// ── Shared shape builders (one audited place for each operation kind) ──────────
const create = <T = any>(channel: string, data: Dict) => tauriAdapter.invoke<T>(channel, { data });
const update = <T = any>(channel: string, id: string, data: Dict) =>
  tauriAdapter.invoke<T>(channel, { id, data });
const getOne = <T = any>(channel: string, id: string) => tauriAdapter.invoke<T>(channel, { id });
/**
 * Delete returns the ROWS AFFECTED for every canonical register. 0 means the row
 * was already gone — not a success. Callers that toast on delete must check it
 * (`deleteIntegrityAudit.test.ts` guards the shape), otherwise a delete of a
 * fabricated or already-removed id reads as a completed removal.
 */
const remove = (channel: string, id: string) => tauriAdapter.invoke<number>(channel, { id });
const list = <T = any>(channel: string, projectId?: string) =>
  tauriAdapter.invoke<T>(channel, projectId ? { projectId } : {});

/**
 * Build the standard 5-op CRUD surface for a register/entity, typed to its wire type W.
 * - Returns default to W (override the generic if a caller wants `any`).
 * - create/update payloads are checked as `Partial<W>`, catching field-name typos at
 *   the call site against the Rust-generated source of truth.
 */
function crud<W>(base: string) {
  return {
    list: <T = W[]>(projectId?: string) => list<T>(`${base}:list`, projectId),
    get: <T = W>(id: string) => getOne<T>(`${base}:get`, id),
    create: <T = W>(data: Partial<W>) => create<T>(`${base}:create`, data as Dict),
    update: <T = W>(id: string, data: Partial<W>) => update<T>(`${base}:update`, id, data as Dict),
    delete: (id: string) => remove(`${base}:delete`, id),
  };
}

export const ipc = {
  project: {
    ...crud<Project>('project'),
    /**
     * Move a project between lifecycle states — Active / Frozen / Closed.
     *
     * Deliberately NOT the generic `update`: a state change has to stamp who,
     * when and why, and Rust refuses to let `project_update` write `lifecycle`
     * for exactly that reason. This is the one door, so the audit trail cannot
     * be bypassed by whoever happens to hold the row.
     */
    setLifecycle: (id: string, lifecycle: 'active' | 'frozen' | 'closed', options: { changedBy?: string; note?: string } = {}) =>
      tauriAdapter.invoke<Project>('project_lifecycle_set', {
        id,
        lifecycle,
        changedBy: options.changedBy ?? 'ui',
        note: options.note ?? '',
      }),
  },
  task: {
    ...crud<Task>('task'),
    /**
     * Create a whole VALIDATED task batch in one native transaction.
     *
     * The renderer validates and authorises every item first; Rust re-checks the
     * project is Active and uses `batchId` as the exactly-once identity, so a
     * retry or restart returns the rows it already created instead of inserting
     * them twice. This is the only path that creates more than one task per
     * decision.
     */
    createBatch: (data: {
      projectId: string;
      batchId: string;
      tasks: Array<Record<string, unknown>>;
    }) =>
      tauriAdapter.invoke<{
        batchId: string;
        created: Task[];
        existing: Task[];
        replayed: boolean;
      }>('task:createBatch', data),
  },
  note: crud<Note>('note'),
  rfi: {
    ...crud<Rfi>('rfi'),
    /**
     * Preview or apply application-owned numbers to a project's UNNUMBERED
     * RFIs. Idempotent and preview-first: `apply = false` writes nothing. A
     * non-blank number is never renumbered. Returns the proposed/applied
     * `{ id, subject, rfiNo }` per row.
     */
    backfillNumbers: (projectId: string, apply: boolean) =>
      tauriAdapter.invoke<Array<{ id: string; subject: string; rfiNo: string }>>(
        'rfi_backfill_numbers',
        { projectId, apply }
      ),
  },
  risk: crud<ProjectRisk>('risk'),
  co: crud<ChangeOrder>('co'),
  submittal: crud<ProjectSubmittal>('submittal'),
  transmittal: crud<Transmittal>('transmittal'),
  contact: crud<ProjectContact>('contact'),
  emailIntel: crud<EmailIntel>('emailIntel'),
  atlasMemory: crud<AtlasMemory>('atlasMemory'),
  meetingMinutes: crud<MeetingMinutes>('meetingMinutes'),

  /**
   * AI request telemetry.
   *
   * The Rust command's parameter is `hours_back`, which Tauri maps from the JS key
   * `hoursBack`. Anything else — `hours_back`, `limit`, a typo — is SILENTLY
   * ignored and the command returns its 24-hour default, so a wrong argument name
   * looks exactly like success. That is the third time this class has cost real
   * time in this codebase (`start_date`/`startDate`, `from`/`to`, and this one),
   * and a typed wrapper is the cheap way to end it for THIS call: there is exactly
   * one place to pass the window, and its name is fixed by the type.
   */
  aiPerformance: {
    list: (hoursBack?: number) =>
      tauriAdapter.invoke<AIModelPerformance[]>('ai:performanceList', { hoursBack }),
  },

  /**
   * The active data root and whether this instance runs against an alternate
   * one (GUNNARS_DATA_DIR / GUNNARS_DB_PATH). Drives the visible ISOLATED / TEST
   * DATA indicator, so an operator cannot mistake a test instance for
   * production. Read-only.
   */
  system: {
    dataRootStatus: () =>
      tauriAdapter.invoke<{ root: string; isolated: boolean; label: string }>(
        'data_root_status',
        undefined
      ),
    /** A supported, clean application quit (v3.79.20). */
    quit: () => tauriAdapter.invoke<void>('quit_application', undefined),
    /** Read-only `PRAGMA integrity_check` diagnostic (v3.79.20). */
    integrityCheck: () =>
      tauriAdapter.invoke<{ result: string }>('db_integrity_check', undefined),
  },

  // Procurement (tendering) register (schema v22). Packages use the standard CRUD
  // (list by projectId); bidders filter by packageId (or projectId) so they get a
  // bespoke `list` instead of the generic project-scoped one.
  procurement: {
    package: crud<ProcurementPackage>('procurementPackage'),
    bidder: {
      list: <T = ProcurementBidder[]>(filter?: { packageId?: string; projectId?: string }) =>
        tauriAdapter.invoke<T>('procurementBidder:list', filter ?? {}),
      get: <T = ProcurementBidder>(id: string) => getOne<T>('procurementBidder:get', id),
      create: <T = ProcurementBidder>(data: Partial<ProcurementBidder>) =>
        create<T>('procurementBidder:create', data as Dict),
      update: <T = ProcurementBidder>(id: string, data: Partial<ProcurementBidder>) =>
        update<T>('procurementBidder:update', id, data as Dict),
      delete: (id: string) => remove('procurementBidder:delete', id),
    },
  },

  // Design coordination (Samræming) register (schema v23). Milestones/gates use the
  // standard project-scoped CRUD; interfaces (handoffs) filter by projectId AND/OR
  // milestoneId, so they get a bespoke `list` like procurement bidders.
  coordination: {
    milestone: crud<CoordinationMilestone>('coordinationMilestone'),
    interface: {
      list: <T = CoordinationInterface[]>(filter?: { projectId?: string; milestoneId?: string }) =>
        tauriAdapter.invoke<T>('coordinationInterface:list', filter ?? {}),
      get: <T = CoordinationInterface>(id: string) => getOne<T>('coordinationInterface:get', id),
      create: <T = CoordinationInterface>(data: Partial<CoordinationInterface>) =>
        create<T>('coordinationInterface:create', data as Dict),
      update: <T = CoordinationInterface>(id: string, data: Partial<CoordinationInterface>) =>
        update<T>('coordinationInterface:update', id, data as Dict),
      delete: (id: string) => remove('coordinationInterface:delete', id),
    },
    // Readiness: per-discipline per-gate self-report. Upsert is idempotent within a day
    // (Rust ON CONFLICT); list returns all dated snapshots for the trend.
    readiness: {
      list: <T = CoordinationReadiness[]>(projectId?: string) =>
        tauriAdapter.invoke<T>('coordinationReadiness:list', projectId ? { projectId } : {}),
      upsert: <T = CoordinationReadiness>(data: Partial<CoordinationReadiness>) =>
        create<T>('coordinationReadiness:upsert', data as Dict),
    },
  },

  // Time entries: the create/update payload uses `hours` (the Rust side derives
  // durationMinutes), so the input shape differs from the TimeEntry return type —
  // kept as a loose Dict rather than Partial<TimeEntry>.
  timeEntry: {
    list: <T = any>(filter?: Dict) => tauriAdapter.invoke<T>('timeEntry:list', filter ?? {}),
    create: <T = any>(data: Dict) => create<T>('timeEntry:create', data),
    update: <T = any>(id: string, data: Dict) => update<T>('timeEntry:update', id, data),
    delete: (id: string) => remove('timeEntry:delete', id),
  },

  knowledgebase: {
    list: <T = KnowledgeBase[]>() => tauriAdapter.invoke<T>('knowledgebase:list', undefined),
    create: (data: Partial<KnowledgeBase>) => create<KnowledgeBase>('knowledgebase:create', data as Dict),
    update: (id: string, data: Partial<KnowledgeBase>) =>
      update<KnowledgeBase>('knowledgebase:update', id, data as Dict),
    // A Notebook is a SOURCE: the command returns a purge report, not a bare
    // row count. Read `removed` (see documentDeletion.ts for the full contract).
    delete: (id: string) =>
      tauriAdapter.invoke<{ removed: number; fileCleanupErrors: string[] }>('knowledgebase:delete', {
        id,
      }),

    /**
     * Write a generated document into the notebook's managed library folder.
     * Bytes cross the IPC boundary base64-encoded (JSON transport).
     */
    writeLibraryFile: (knowledgeBaseId: string, fileName: string, base64Content: string) =>
      tauriAdapter.invoke<{ success: boolean; path: string; fileName: string; bytes: number }>(
        'knowledgebase:writeLibraryFile',
        { knowledgeBaseId, fileName, base64Content }
      ),

    /** List the generated documents in a notebook's library folder, newest first. */
    listLibraryFiles: (knowledgeBaseId: string) =>
      tauriAdapter.invoke<
        Array<{ name: string; path: string; bytes: number; modifiedAt: number }>
      >('knowledgebase:listLibraryFiles', { knowledgeBaseId }),
  },

  // Image re-analysis (v3.79.21) — re-run vision on an EXISTING asset with the
  // current provider, reusing the original image.
  visionAssets: {
    reanalysisCandidates: <T = VisionAssetView[]>(projectId?: string | null, limit?: number) =>
      tauriAdapter.invoke<T>('vision_reanalysis_candidates', { projectId: projectId ?? null, limit }),
    reanalyze: (
      assetId: string,
      projectId?: string | null
    ) =>
      tauriAdapter.invoke<{
        status: string;
        assetId: string;
        projectId?: string | null;
        name: string;
        jobId: string;
        previousVisionModel?: string | null;
        previousRevisionId?: string | null;
      }>('vision_reanalyze', { assetId, projectId: projectId ?? null }),
    // Blocker 2: the complete, durable analysis history of one asset. The
    // current revision is flagged; every prior interpretation is recoverable.
    history: <T = {
      assetId: string;
      projectId?: string | null;
      currentRevisionId: string;
      revisionCount: number;
      revisions: VisionRevisionView[];
    }>(assetId: string, projectId?: string | null) =>
      tauriAdapter.invoke<T>('vision_analysis_history', { assetId, projectId: projectId ?? null }),
  },

  // Workflow rules — Rust `rule_create(rule)` / `rule_update(rule)` take a `rule`
  // arg, NOT `data` (the adapter has a matching create-exception).
  rule: {
    list: <T = any>() => tauriAdapter.invoke<T>('rule:list', undefined),
    create: (rule: Dict) => tauriAdapter.invoke<void>('rule:create', { rule }),
    update: (rule: Dict) => tauriAdapter.invoke<void>('rule:update', { rule }),
    toggle: (id: string, enabled: boolean) =>
      tauriAdapter.invoke<void>('rule:toggle', { id, enabled }),
    recordTrigger: (id: string, timestamp: number) =>
      tauriAdapter.invoke<void>('rule:record_trigger', { id, timestamp }),
    delete: (id: string) => remove('rule:delete', id),
  },

  // Living project brief — Rust `project_brief_load(project_id)` / `project_brief_save(data)`.
  projectBrief: {
    load: <T = any>(projectId: string) =>
      tauriAdapter.invoke<T>('project_brief_load', { projectId }),
    save: (data: Dict) => tauriAdapter.invoke<void>('project_brief_save', { data }),
  },

  /**
   * Deferred, conditional action (schema v25). "Remind me Friday if this is
   * still open" — the thing that had nowhere to live, because the only
   * future-facing mechanism was snooze, which HIDES work instead of chasing it.
   *
   * `due` returns intents whose time has come; the CONDITION is evaluated
   * caller-side, because what "still open" means lives in `taskStatus.ts` and
   * SQL must not grow a second opinion about it.
   */
  scheduledIntent: {
    create: <T = ScheduledIntent>(data: Dict) =>
      tauriAdapter.invoke<T>('scheduled_intent_create', { data }),
    list: <T = ScheduledIntent[]>(projectId?: string, status?: string) =>
      tauriAdapter.invoke<T>('scheduled_intent_list', { projectId, status }),
    due: <T = ScheduledIntent[]>(now?: number) =>
      tauriAdapter.invoke<T>('scheduled_intent_due', { now }),
    // Stage 2D (N8) — atomic claim before acting. `due()` + act + `resolve()`
    // was a check-then-act race: two callers could both see `pending`, both
    // execute the action, and `resolve()`'s unconditional UPDATE had no way
    // to tell. `claim()` returns the claim TOKEN only for the caller whose
    // `WHERE status='pending'` UPDATE actually matched a row — the other caller
    // sees `null` and must not act.
    //
    // The token is the CALLER FENCE, not a convenience: `status='claimed'`
    // alone only proves that *some* runner holds the row, so a claimant that was
    // released by the stale sweep and replaced by another runner would still see
    // `claimed`. Every transition below requires the token, so a replaced claim
    // can never accept the old claimant's write.
    claim: (id: string) => tauriAdapter.invoke<number | null>('scheduled_intent_claim', { id }),
    // B3 — the durable pre-send marker. `claim()` alone cannot tell a crash
    // BEFORE any send (safe to retry) from a crash AFTER the send began (may
    // already have reached the user). This moves a claimed row to `delivering`
    // and returns the ATTEMPT token (the row stamp changed), which resolve()
    // and reschedule() must then present. `null` = the claim was lost.
    beginDelivery: (id: string, claimToken: number) =>
      tauriAdapter.invoke<number | null>('scheduled_intent_begin_delivery', { id, claimToken }),
    release: (id: string, claimToken: number) =>
      tauriAdapter.invoke<boolean>('scheduled_intent_release', { id, claimToken }),
    // Recovers a claim a crashed process never released — see the Rust
    // command's doc comment. `olderThanMs` should exceed any real
    // claim-to-resolve span by a wide margin.
    releaseStaleClaims: (olderThanMs: number) =>
      tauriAdapter.invoke<number>('scheduled_intent_release_stale_claims', { olderThanMs }),
    // B3 — a delivery attempt that was not confirmed is marked
    // `delivery_unconfirmed` and is NOT re-sent automatically. Returns exactly
    // the rows that transitioned, so the caller can record one Activity item
    // per unconfirmed commitment.
    recoverStaleDeliveries: <T = ScheduledIntent[]>(olderThanMs: number) =>
      tauriAdapter.invoke<T>('scheduled_intent_recover_stale_deliveries', { olderThanMs }),
    // Confirmed outcome for a NON-Mission commitment. Only `fired`/`expired` are
    // accepted, the source must still be this caller's live claim, and a Mission
    // row is refused — its outcome and lifecycle move together in
    // `updateMission`. A refused resolution REJECTS rather than reporting a
    // silent success.
    resolve: <T = ScheduledIntent>(
      id: string,
      status: 'fired' | 'expired',
      resultSummary: string | undefined,
      claimToken: number,
    ) => tauriAdapter.invoke<T>('scheduled_intent_resolve', { id, status, resultSummary, claimToken }),
    // Routines (Delivery 2) — the non-terminal counterpart to resolve(): puts
    // the row back to `pending` with `fireAt` advanced instead of a terminal
    // status. `claimed → pending` (nothing dispatched) and `delivering →
    // pending` (the SAME attempt owner re-arming after a completed occurrence)
    // are the only allowed transitions; both require the caller's token.
    reschedule: (id: string, nextFireAt: number, resultSummary: string | undefined, claimToken: number) =>
      tauriAdapter.invoke<boolean>('scheduled_intent_reschedule', {
        id, nextFireAt, resultSummary, claimToken,
      }),
    // Delivery 6 — the ONE Mission transition: writes the OUTCOME and derives
    // its LIFECYCLE (`completed → fired`, `blocked → expired`, otherwise
    // `pending`) in the same guarded statement. Token-guarded, so an event
    // activation and the fallback sweep cannot both apply, and a runner whose
    // claim was replaced cannot overwrite a newer result.
    updateMission: (
      id: string,
      missionStatus: 'active' | 'needs_attention' | 'completed' | 'blocked',
      lastStatus: string,
      lastImpact: string,
      nextFireAt: number,
      resultSummary: string | undefined,
      claimToken: number,
    ) =>
      tauriAdapter.invoke<boolean>('scheduled_intent_update_mission', {
        id, missionStatus, lastStatus, lastImpact, nextFireAt, resultSummary, claimToken,
      }),
    // User-initiated Pause/Resume/Cancel from the Commitments UI — never the
    // runner's own outcome recording, which stays resolve()/reschedule()'s job.
    setStatus: <T = ScheduledIntent>(id: string, status: 'pending' | 'paused' | 'cancelled') =>
      tauriAdapter.invoke<T>('scheduled_intent_set_status', { id, status }),
    delete: (id: string) => tauriAdapter.invoke<number>('scheduled_intent_delete', { id }),
  },
  // Delivery 7 — the Atlas Activity ledger. `list` with `onlyAttention` IS the
  // Inbox: one source of truth, no copied table.
  atlasActivity: {
    create: <T = AtlasActivity>(data: Dict) => tauriAdapter.invoke<T>('atlas_activity_create', { data }),
    list: <T = AtlasActivity[]>(
      projectId?: string,
      onlyAttention?: boolean,
      includeResolved?: boolean,
      limit?: number,
    ) => tauriAdapter.invoke<T>('atlas_activity_list', { projectId, onlyAttention, includeResolved, limit }),
    attentionCount: <T = number>(projectId?: string) =>
      tauriAdapter.invoke<T>('atlas_activity_attention_count', { projectId }),
    markSeen: <T = number>() => tauriAdapter.invoke<T>('atlas_activity_mark_seen', {}),
    acknowledge: <T = boolean>(id: string) => tauriAdapter.invoke<T>('atlas_activity_acknowledge', { id }),
    resolveBySource: <T = number>(sourceId: string, eventType?: string) =>
      tauriAdapter.invoke<T>('atlas_activity_resolve_by_source', { sourceId, eventType }),
  },
  // Delivery 9 — durable Mission action proposals. `claim` is the exactly-once
  // gate: only the caller it returns true for may execute the action.
  //
  // Two producers share this ONE proposal subsystem: a Mission
  // (`sourceKind: 'mission'`, identified by `commitmentId`) and a communication
  // (`sourceKind: 'communication'`, identified by `sourceCommunicationId`).
  // `dedupePrefix` is how the communication side asks "is there already a
  // pending proposal about this entity and field?" without loading every row.
  atlasProposal: {
    create: <T = AtlasActionProposal>(data: Dict) => tauriAdapter.invoke<T>('atlas_proposal_create', { data }),
    get: <T = AtlasActionProposal | null>(id: string) => tauriAdapter.invoke<T>('atlas_proposal_get', { id }),
    list: <T = AtlasActionProposal[]>(
      projectId?: string,
      status?: string,
      limit?: number,
      sourceKind?: string,
      dedupePrefix?: string,
    ) =>
      tauriAdapter.invoke<T>('atlas_proposal_list', {
        projectId,
        status,
        limit,
        sourceKind,
        dedupePrefix,
      }),
    claim: <T = boolean>(id: string) => tauriAdapter.invoke<T>('atlas_proposal_claim', { id }),
    markApplied: <T = boolean>(id: string) => tauriAdapter.invoke<T>('atlas_proposal_mark_applied', { id }),
    markFailed: <T = boolean>(id: string, reason: string) =>
      tauriAdapter.invoke<T>('atlas_proposal_mark_failed', { id, reason }),
    deny: <T = boolean>(id: string) => tauriAdapter.invoke<T>('atlas_proposal_deny', { id }),
    defer: <T = boolean>(id: string) => tauriAdapter.invoke<T>('atlas_proposal_defer', { id }),
    restore: <T = boolean>(id: string) => tauriAdapter.invoke<T>('atlas_proposal_restore', { id }),
    expire: <T = boolean>(id: string, reason: string) => tauriAdapter.invoke<T>('atlas_proposal_expire', { id, reason }),
    expireForCommitment: <T = number>(commitmentId: string) =>
      tauriAdapter.invoke<T>('atlas_proposal_expire_for_commitment', { commitmentId }),
  },

  // B3 v1 P-8a — meeting-proposal STORAGE only. These are NOT model tools and
  // are not in any autonomous whitelist. `upsert` recomputes identity, evidence
  // and keys in Rust from the saved meeting; the renderer supplies only what was
  // extracted. `list` is meeting-scoped and reports `total`/`truncated`, so a page
  // is never presented as the whole meeting.
  //
  // Nothing here approves, claims, executes or writes a task. The claim/dispatch/
  // receipt columns exist (schema v43) but stay inert until P-8b.
  atlasMeetingProposal: {
    upsert: <T = MeetingProposalUpsertResult>(data: Dict) =>
      tauriAdapter.invoke<T>('atlas_meeting_proposal_upsert', { data }),
    list: <T = MeetingProposalPage>(
      meetingId: string,
      status?: string,
      limit?: number,
      offset?: number,
    ) =>
      tauriAdapter.invoke<T>('atlas_meeting_proposal_list', {
        meetingId,
        status,
        limit,
        offset,
      }),
    // P-12 source reconciliation. A `proposalId` checks exactly one row (the
    // apply/review path). Without it, one bounded page of pending rows is
    // checked; `truncated` + `nextCursor` continue the walk so a large meeting
    // cannot starve behind its own first page. It writes no task and never
    // claims or approves anything.
    reconcile: <T = MeetingProposalReconcileResult>(
      meetingId: string,
      proposalId?: string,
      cursor?: string,
    ) =>
      tauriAdapter.invoke<T>('atlas_meeting_proposal_reconcile', {
        meetingId,
        proposalId,
        cursor,
      }),
    // ── P-9 apply lifecycle. These are trusted execution-context calls, never
    // model tools. The claim owner/token/lease are app-minted; a model cannot
    // supply them. `outcome` is the authoritative read after ANY execution.
    claim: <T = boolean>(id: string, owner: string, token: string, leaseUntil: number) =>
      tauriAdapter.invoke<T>('atlas_meeting_proposal_claim', { id, owner, token, leaseUntil }),
    dispatch: <T = boolean>(id: string, token: string, leaseUntil: number) =>
      tauriAdapter.invoke<T>('atlas_meeting_proposal_dispatch', { id, token, leaseUntil }),
    expire: <T = boolean>(
      id: string,
      expectedStatus: string,
      claimToken: string,
      reason: string,
    ) =>
      tauriAdapter.invoke<T>('atlas_meeting_proposal_expire', {
        id,
        expectedStatus,
        claimToken,
        reason,
      }),
    fail: <T = boolean>(
      id: string,
      claimToken: string,
      reason: string,
      resultType = '',
      resultId = '',
      resultSummary = '',
    ) =>
      tauriAdapter.invoke<T>('atlas_meeting_proposal_fail', {
        id,
        claimToken,
        reason,
        resultType,
        resultId,
        resultSummary,
      }),
    outcome: <T = MeetingProposalOutcome>(id: string) =>
      tauriAdapter.invoke<T>('atlas_meeting_proposal_outcome', { id }),
    recover: <T = MeetingProposalRecoveryResult>(
      meetingId: string,
      owner: string,
      activeClaimTokens: string[],
      cursor?: string,
    ) =>
      tauriAdapter.invoke<T>('atlas_meeting_proposal_recover', {
        meetingId,
        owner,
        activeClaimTokens,
        cursor,
      }),
  },

  // Live Communications Intelligence — the communications ledger. Identity is
  // `(provider, externalId)`, enforced by a UNIQUE index in Rust, so ingestion is
  // exactly-once across restarts and overlapping polls.
  communication: {
    upsert: <T = CommunicationUpsertResult>(data: Dict) =>
      tauriAdapter.invoke<T>('communication_upsert', { data }),
    get: <T = Communication | null>(id: string) => tauriAdapter.invoke<T>('communication_get', { id }),
    list: <T = Communication[]>(
      projectId?: string,
      associationState?: string,
      analysisState?: string,
      kind?: string,
      limit?: number,
    ) =>
      tauriAdapter.invoke<T>('communication_list', {
        projectId,
        associationState,
        analysisState,
        kind,
        limit,
      }),
    pendingAnalysis: <T = Communication[]>(limit?: number, projectId?: string) =>
      tauriAdapter.invoke<T>('communication_pending_analysis', { limit, projectId }),
    /**
     * Bounded, read-only search over the ONE communications ledger — the same
     * rows the watchers write and the evidence dialog opens. Nothing here
     * mutates, analyses or re-reads the provider.
     */
    search: <T = Communication[]>(
      criteria: {
        text?: string;
        sender?: string;
        subject?: string;
        projectId?: string;
        threadId?: string;
        kind?: 'email' | 'meeting';
        sinceMs?: number;
        untilMs?: number;
        limit?: number;
        /** Exact provider identities to read back (v3.67.0). */
        externalIds?: string[];
      } = {},
    ) =>
      tauriAdapter.invoke<T>('communication_search', {
        text: criteria.text,
        sender: criteria.sender,
        subject: criteria.subject,
        projectId: criteria.projectId,
        threadId: criteria.threadId,
        kind: criteria.kind,
        sinceMs: criteria.sinceMs,
        untilMs: criteria.untilMs,
        externalIds: criteria.externalIds,
        limit: criteria.limit,
      }),
    thread: <T = Communication[]>(provider: string, threadId: string, excludeId?: string, limit?: number) =>
      tauriAdapter.invoke<T>('communication_thread', { provider, threadId, excludeId, limit }),
    update: <T = Communication>(id: string, data: Dict) =>
      tauriAdapter.invoke<T>('communication_update', { id, data }),
  },

  /**
   * Phase 4 — read ONE attachment of ONE project email.
   *
   * The API deliberately carries the LEDGER id, never an Outlook EntryID and
   * never a filesystem path: the Rust side resolves the provider identity from
   * its own row and refuses unless the row belongs to `expectedProjectId`.
   * See `commands/attachment.rs`.
   */
  outlook: {
    readAttachment: <T = AttachmentReadWire>(args: {
      communicationId: string;
      attachmentIndex: number;
      expectedProjectId: string;
      /** Phase 3.77: also return the exact bytes (bounded) for visual reading. */
      includeContent?: boolean;
    }) =>
      tauriAdapter.invoke<T>('outlook_read_attachment', {
        communicationId: args.communicationId,
        attachmentIndex: args.attachmentIndex,
        expectedProjectId: args.expectedProjectId,
        includeContent: args.includeContent === true,
      }),
  },

  /**
   * Phase 3.77 — the visual reader's backend. The app owns which server answers
   * visual reads; production is the configured local Ollama endpoint and
   * `GNN_VISION_BASE_URL` is the test seam (`vision_backend_info`).
   *
   * The TRANSPORT is Rust, not the renderer: the WebView origin
   * (`http://tauri.localhost`) is refused by a default Ollama (CORS 403,
   * measured), so a renderer fetch can never reach it. Prompts and schema stay
   * in `lib/vision/reader.ts`; `read` is a transport with a model and a prompt.
   */
  vision: {
    backendInfo: <T = { baseUrl: string; provider: string; available: boolean; reasonCode?: string; reason?: string }>(
      model?: string
    ) => tauriAdapter.invoke<T>('vision_backend_info', { model }),
    read: (args: { imageBase64: string; prompt: string; model: string }) =>
      tauriAdapter.invoke<{ content: string }>('vision_read', {
        imageBase64: args.imageBase64,
        prompt: args.prompt,
        model: args.model,
      }),
  },

  /**
   * Edges between registers (schema v25). The schema previously had only
   * `change_orders.linked_rfi_id` and `transmittals.linked_rfi_id` — no
   * RFI-to-task link at all — so downstream impact could only be inferred from
   * prose. `list` matches in BOTH directions: an RFI asks what it affects, a
   * task asks what is holding it up, and neither should have to ask twice.
   */
  entityLink: {
    create: <T = EntityLink>(data: Dict) => tauriAdapter.invoke<T>('entity_link_create', { data }),
    list: <T = EntityLink[]>(entityType?: string, entityId?: string, projectId?: string) =>
      tauriAdapter.invoke<T>('entity_link_list', { entityType, entityId, projectId }),
    delete: (id: string) => tauriAdapter.invoke<number>('entity_link_delete', { id }),
  },

  /**
   * Assistant memory (schema v39) — open loops and project aliases.
   *
   * Not the generic `crud` surface: neither is addressed by a single id alone.
   * Open loops dedupe on `dedupeKey` and are listed by project/state; aliases
   * dedupe on (aliasKey, projectId) and the Rust command owns the
   * one-project-per-alias rule. Explicit wrappers, so the shapes cannot drift.
   */
  assistantOpenLoop: {
    upsert: <T = AssistantOpenLoop>(data: Dict) =>
      tauriAdapter.invoke<T>('assistant_open_loop_upsert', { data }),
    get: <T = AssistantOpenLoop | null>(id: string) =>
      tauriAdapter.invoke<T>('assistant_open_loop_get', { id }),
    list: <T = AssistantOpenLoop[]>(
      criteria: { projectId?: string; state?: string; includeTerminal?: boolean; limit?: number } = {},
    ) =>
      tauriAdapter.invoke<T>('assistant_open_loop_list', {
        projectId: criteria.projectId,
        state: criteria.state,
        includeTerminal: criteria.includeTerminal,
        limit: criteria.limit,
      }),
    update: <T = AssistantOpenLoop>(id: string, data: Dict) =>
      tauriAdapter.invoke<T>('assistant_open_loop_update', { id, data }),
  },

  assistantAlias: {
    upsert: <T = AssistantAlias>(data: Dict) => tauriAdapter.invoke<T>('assistant_alias_upsert', { data }),
    list: <T = AssistantAlias[]>(projectId?: string, limit?: number) =>
      tauriAdapter.invoke<T>('assistant_alias_list', { projectId, limit }),
  },

  /**
   * Durable user assertions (Stage 6, schema v41) — the ONE explicit home for a
   * durable user claim. Explicit wrappers: promotion resolves a REAL source and
   * copies its semantics; the Rust command owns the schema and lineage rules.
   */
  assertion: {
    create: <T = ProjectMemoryAssertion>(data: Dict) =>
      tauriAdapter.invoke<T>('assertion_create', { data }),
    get: <T = ProjectMemoryAssertion | null>(id: string) =>
      tauriAdapter.invoke<T>('assertion_get', { id }),
    getByDedupe: <T = ProjectMemoryAssertion | null>(dedupeKey: string) =>
      tauriAdapter.invoke<T>('assertion_get_by_dedupe', { dedupeKey }),
    list: <T = ProjectMemoryAssertion[]>(
      criteria: {
        scope?: string;
        projectId?: string;
        includeGlobal?: boolean;
        includeRetracted?: boolean;
        includeSuperseded?: boolean;
        limit?: number;
      } = {},
    ) =>
      tauriAdapter.invoke<T>('assertion_list', {
        scope: criteria.scope,
        projectId: criteria.projectId,
        includeGlobal: criteria.includeGlobal,
        includeRetracted: criteria.includeRetracted,
        includeSuperseded: criteria.includeSuperseded,
        limit: criteria.limit,
      }),
    retract: <T = ProjectMemoryAssertion>(id: string) =>
      tauriAdapter.invoke<T>('assertion_retract', { id }),
  },
};
