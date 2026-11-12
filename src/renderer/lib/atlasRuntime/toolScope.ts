/**
 * B2 PROJECT ISOLATION — the ONE code-grounded tool-scope classification.
 *
 * A project-scoped cloud authorization was given for ONE project. Everything
 * the follow-up provider request carries must therefore be attributable to
 * that project. The old rule asked only "does this tool's schema advertise a
 * `projectId` parameter?", which is a statement about the INTERFACE, not about
 * what the handler reads:
 *
 *   • `list_contacts` has no `projectId` and lists the whole address book;
 *   • `whats_next` has no `projectId`, reads every project's tasks/events and
 *     (before this correction) wrote a note into an arbitrary project;
 *   • `fetch_inbox`, `check_calendar`, `review_communications`, `list_projects`,
 *     `global_search` and `get_dashboard_insights` are portfolio-wide by design.
 *
 * So scope is classified HERE, from the real handlers, and the classification
 * is the runtime gate:
 *
 *   • `project`   — the handler reads/writes rows of ONE project. It must be
 *                   bound to the authorized project before it runs.
 *   • `portfolio` — the handler reads/writes across projects. A project-scoped
 *                   cloud grant REFUSES it; a portfolio grant (projectId: null)
 *                   may run it.
 *   • `global`    — app-wide UI or external data that is not a project record
 *                   (web search, the Results panel). It cannot carry another
 *                   project's rows.
 *   • `target`    — the handler addresses ONE row by id/name and the row's
 *                   project is only known after it is read. A read must prove
 *                   its project before its result may enter cloud context.
 *   • `unknown`   — not classified. FAILS CLOSED.
 *
 * COMPLETENESS IS ENFORCED, NOT ASSUMED. `toolScopeCoverage.test.ts` enumerates
 * every advertised chat/local tool and fails on one that is absent here. A new
 * tool therefore has to state its scope before it can ship — it can never
 * silently inherit a permissive default. The runtime `unknown` arm is the
 * second line of defence.
 *
 * This is a classification layer over the EXISTING catalogue
 * (`toolSchemas.ts` / `getChatTools()`), not a second tool registry: it names
 * tools already declared there, reuses `isWriteOperationName` for the write
 * half, and has no descriptions, schemas or handlers of its own.
 */
import { isWriteOperationName } from '../writePredicate';

export type ToolScopeKind = 'project' | 'portfolio' | 'global' | 'target' | 'unknown';
export type ToolEffect = 'read' | 'write';

export interface ToolScope {
  kind: ToolScopeKind;
  effect: ToolEffect;
  /** Why this classification is correct, for the reviewer and the guard test. */
  reason: string;
}

/**
 * Rows/settings of exactly ONE project. These are not necessarily tools whose
 * schema advertises `projectId`: folder tools, proposal coordination and
 * `apply_workflow_proposals` resolve the project from the trusted execution
 * context instead. That is why they are listed rather than schema-derived.
 */
const PROJECT_READ: ReadonlySet<string> = new Set([
  'list_tasks',
  'list_events',
  'list_notes',
  'search_notes',
  'list_photos',
  'check_schedule',
  'summarize_project',
  'get_project_context',
  'get_project_overview',
  'folder_list',
  'folder_read_file',
  'folder_file_exists',
  'list_cost_estimates',
  'summarize_cost_estimate',
  'compare_cost_estimates',
  'reconcile_estimate',
  'search_knowledge_base',
  // Project-scoped form lists only the notebooks linked to ONE project. The
  // portfolio form (no projectId) is only reachable when the turn is not
  // project-scoped, so a project cloud grant can never enumerate every project.
  'list_knowledge_bases',
  'list_vision_assets',
  'propose_canonical_records',
  'list_transmittals',
  'list_rfis',
  'list_risks',
  'list_submittals',
  'list_procurement',
  'list_coordination',
  'list_coordination_readiness',
  'list_meeting_minutes',
  'read_meeting_minutes',
  'list_deliverables',
  'list_emails',
  'read_attachment',
  'list_communications',
  'search_communications',
  // A project-scoped mailbox read/analysis. Both tools accept `projectId`; the
  // executor BINDS a project-scoped cloud grant to it, the handler filters the
  // provider's messages to that project before anything enters the cloud
  // request, and the review pipeline analyses only that project's queue. Before
  // this they were portfolio tools, so every real project email turn was refused
  // with PROJECT_NOT_AUTHORIZED before the handler ran.
  'fetch_inbox',
  'review_communications',
  'list_open_loops',
  'list_memories',
  'list_atlas_activity',
  'list_reminders',
  'list_links',
  'list_finance_rows',
  'list_change_orders',
  'run_skill',
  'list_artifacts',
  'read_artifact',
  'extract_artifact_actions',
  // 2026-11-10 — professional file reads. Each resolves the source through the
  // project's linked Notebooks only; none can enumerate another project.
  'list_project_documents',
  'inspect_pdf',
  'compare_pdf_revisions',
]);

/** Writes whose handler resolves a project and changes rows of that project. */
const PROJECT_WRITE: ReadonlySet<string> = new Set([
  'create_task',
  'create_tasks',
  'update_task',
  'reschedule_project',
  'update_tasks',
  'create_event',
  'sync_calendar',
  'create_note',
  'folder_write_file',
  'folder_create_directory',
  'folder_delete',
  'generate_stakeholder_report',
  'export_project_document',
  'update_document_classification',
  'update_estimate_index',
  'reanalyze_image',
  'apply_workflow_proposals',
  'create_transmittal',
  'create_rfi',
  'create_risk',
  'create_submittal',
  'create_procurement_package',
  'create_interface',
  'create_coordination_milestone',
  'upsert_coordination_readiness',
  'create_contact',
  'create_meeting_minutes',
  'update_meeting_minutes',
  'attach_meeting_minutes',
  'create_deliverable',
  'update_deliverable',
  'log_email',
  'schedule_reminder',
  'link_entities',
  'watch_for_event',
  'create_mission',
  'add_project_alias',
  'promote_memory',
  'update_procurement_package',
  'update_coordination_milestone',
  'create_change_order',
  'create_artifact',
  // 2026-11-10 — `annotate_pdf` writes ONE new annotated document into a
  // Notebook linked to ONE project, and its source must belong to that same
  // project (the Rust resolver proves it). It is a project write, not a global
  // Notebook write like `create_document`. Leaving it unclassified FAILS CLOSED
  // in the egress gate, which removed it from the cloud request entirely — the
  // live model then reported it had no annotation tool.
  'annotate_pdf',
  // 2026-11-10 — the rest of the professional file toolset. Every one produces
  // a file from sources proved to belong to ONE project and files it into that
  // project's Notebook.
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
  'create_artifact_tasks',
  // Starts a durable supervised run. The run's own actions are separately
  // authority/approval/lifecycle gated; this call is project-bound and must
  // not be started from a grant for a different project.
  'start_jarvis_workflow',
]);

/**
 * Handlers that read or write ACROSS projects. A project-scoped cloud grant
 * refuses them: their result cannot be shown to belong to the authorized
 * project, and their writes cannot be scoped to it.
 */
const PORTFOLIO_READ: ReadonlySet<string> = new Set([
  'list_projects',
  'global_search',
  'get_dashboard_insights',
  'list_contacts',
  'check_calendar',
  'whats_next',
  // Active goals can name projects the grant did not cover.
  'autonomous_list_goals',
]);

const PORTFOLIO_WRITE: ReadonlySet<string> = new Set([
  'create_project',
  'create_project_from_documents',
  'link_notebook_to_project',
]);

/**
 * App-wide or external data that carries no project record: an external web
 * search, or the in-app Results panel. Safe under any cloud authorization.
 */
const GLOBAL_READ: ReadonlySet<string> = new Set(['web_search', 'show_result']);

/**
 * Writes that do not touch a project row. `create_document` files a document
 * into the notebook library; `generate_document` renders a file the user picks
 * a destination for. Neither reads another project.
 */
const GLOBAL_WRITE: ReadonlySet<string> = new Set(['create_document', 'generate_document']);

/**
 * Read ONE row by id, where the row's project is only known from the result.
 * The executor requires the result to state its canonical `projectId`; a
 * missing or different project refuses the result before it can be sent.
 */
const TARGET_READ: ReadonlySet<string> = new Set(['read_communication']);

/**
 * Writes addressed by row id/name. The existing mutation authority binds the
 * exact row (and its project) for a chat turn, and the lifecycle gate re-reads
 * the resolved project. The egress gate additionally refuses an explicit
 * project reference and checks any project metadata the result returns.
 */
const TARGET_WRITE: ReadonlySet<string> = new Set([
  'update_project',
  'update_project_profile',
  'delete_project',
  'delete_task',
  'update_event',
  'delete_event',
  'update_note',
  'delete_note',
  'update_transmittal',
  'update_rfi',
  'update_risk',
  'update_submittal',
  'add_bidder',
  'update_bidder',
  'update_interface',
  'update_contact',
  'update_email',
  'update_change_order',
  'save_cost_estimate_to_notebook',
  'resolve_open_loop',
  'retract_memory',
]);

function build(): ReadonlyMap<string, ToolScope> {
  const map = new Map<string, ToolScope>();
  const add = (names: ReadonlySet<string>, scope: ToolScope): void => {
    for (const name of names) {
      if (map.has(name)) throw new Error(`toolScope: duplicate classification for ${name}`);
      map.set(name, scope);
    }
  };
  add(PROJECT_READ, {
    kind: 'project',
    effect: 'read',
    reason: 'reads rows of one project; bound to the authorized project before execution',
  });
  add(PROJECT_WRITE, {
    kind: 'project',
    effect: 'write',
    reason: 'writes/changes rows of one project; bound to the authorized project',
  });
  add(PORTFOLIO_READ, {
    kind: 'portfolio',
    effect: 'read',
    reason: 'reads across projects; a project-scoped grant cannot prove the result is in scope',
  });
  add(PORTFOLIO_WRITE, {
    kind: 'portfolio',
    effect: 'write',
    reason: 'creates or links portfolio-level records; a project-scoped grant cannot scope it',
  });
  add(GLOBAL_READ, {
    kind: 'global',
    effect: 'read',
    reason: 'external/web or UI-only data that carries no project record',
  });
  add(GLOBAL_WRITE, {
    kind: 'global',
    effect: 'write',
    reason: 'creates a document/file that belongs to no project row',
  });
  add(TARGET_READ, {
    kind: 'target',
    effect: 'read',
    reason: 'reads one row by id; its project must be proved by the result',
  });
  add(TARGET_WRITE, {
    kind: 'target',
    effect: 'write',
    reason: 'changes one row by id/name; the existing mutation authority binds the row',
  });
  return map;
}

const TOOL_SCOPES: ReadonlyMap<string, ToolScope> = build();

/**
 * Scope of one tool. An unclassified tool is `unknown` and the cloud-egress
 * gate refuses it; it never inherits `project` or `global`.
 */
export function toolScopeFor(name: string): ToolScope {
  const key = String(name ?? '').trim().toLowerCase();
  const classified = TOOL_SCOPES.get(key);
  if (classified) return classified;
  return {
    kind: 'unknown',
    effect: isWriteOperationName(key) ? 'write' : 'read',
    reason: 'unclassified tool: its data scope cannot be proved',
  };
}

/** True when the tool has an explicit, auditable classification. */
export function isToolScopeClassified(name: string): boolean {
  return TOOL_SCOPES.has(String(name ?? '').trim().toLowerCase());
}

/** Every explicitly classified tool name (the coverage guard's expected set). */
export function classifiedToolNames(): string[] {
  return [...TOOL_SCOPES.keys()].sort();
}

/**
 * Tools that are classified as reads but have an app-owned side effect that is
 * neither a project-register write nor a project-scoped egress. Named so the
 * coverage guard can state the exception instead of silently allowing it, and
 * so the wider read/write classification issue is visible to the architecture
 * audit:
 *
 *   • `fetch_inbox` ingests messages into the communications ledger;
 *   • `review_communications` records analyses/proposals (approval-gated);
 *   • `propose_canonical_records` persists a conversation-scoped proposal set;
 *   • `whats_next` USED to write a Today's Plan note into an arbitrary project
 *     — that undeclared write was removed in this correction, so it is now a
 *     true read.
 */
export const SIDE_EFFECT_READS: ReadonlySet<string> = new Set([
  'fetch_inbox',
  'review_communications',
  'propose_canonical_records',
]);
