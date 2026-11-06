/**
 * Tauri Adapter - Compatibility shim for Electron API
 *
 * This module provides a drop-in replacement for (window as any).electron.invoke
 * by routing calls to Tauri's invoke API with channel name transformation.
 *
 * CRITICAL: This file is the ONLY frontend change required for Tauri migration.
 * All agent logic, tool execution, and UI code remain unchanged.
 *
 * Tauri v2 API Structure (withGlobalTauri: true):
 *   - (window as any).__TAURI__.core.invoke() - for IPC commands
 *   - (window as any).__TAURI__.event.listen() - for event listeners
 *
 * Tauri v1 API Structure (for backward compatibility):
 *   - (window as any).__TAURI__.invoke()
 */

// Type definitions for Tauri v2 global API
import { redactIpcArgsForLog } from './ipcLogRedaction';

interface TauriV2Global {
  core?: {
    invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  };
  invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>; // v1 fallback
  event?: {
    listen: <T>(event: string, handler: (event: { payload: T }) => void) => Promise<() => void>;
    unlisten?: (event: string, handler: any) => Promise<void>;
    emit: <T>(event: string, payload: T) => Promise<void>;
  };
}

// Current invoke and listen handles
let invokeHandle: (<T>(cmd: string, args?: Record<string, unknown>) => Promise<T>) | null = null;
let listenHandle:
  | (<T>(event: string, handler: (event: { payload: T }) => void) => Promise<() => void>)
  | null = null;

/**
 * Initialize the adapter handles from (window as any).__TAURI__
 */
function initTauriHandles(): boolean {
  if (typeof window === 'undefined' || !(window as any).__TAURI__) {
    return false;
  }

  const tauri = (window as any).__TAURI__ as TauriV2Global;

  // Tauri v2 structure (preferred)
  if (tauri.core?.invoke) {
    invokeHandle = tauri.core.invoke;
    console.log('[TauriAdapter] Using Tauri v2 API ((window as any).__TAURI__.core.invoke)');
  }
  // Tauri v1 structure (fallback)
  else if (tauri.invoke) {
    invokeHandle = tauri.invoke;
    console.log('[TauriAdapter] Using Tauri v1 API ((window as any).__TAURI__.invoke)');
  }

  if (tauri.event?.listen) {
    listenHandle = tauri.event.listen;
  }

  return !!invokeHandle;
}

// Channel name mapping: Electron IPC channels → Tauri command names
// Tauri uses snake_case for command names, so we transform the channels
const channelMap: Record<string, string> = {
  // Project
  'project:create': 'project_create',
  'project:list': 'project_list',
  'project:get': 'project_get',
  'project:update': 'project_update',
  'project:delete': 'project_delete',
  'project:summarize': 'project_summarize',
  'project:linkKnowledgeBase': 'project_link_knowledge_base',
  'project:unlinkKnowledgeBase': 'project_unlink_knowledge_base',
  'project:getLinkedKnowledgeBases': 'project_get_linked_knowledge_bases',

  // Task
  'task:create': 'task_create',
  'task:createBatch': 'task_create_batch',
  'task:list': 'task_list',
  'task:get': 'task_get',
  'task:update': 'task_update',
  'task:delete': 'task_delete',
  'task:storeAttachments': 'task_store_attachments',
  'task:deleteAttachment': 'task_delete_attachment',
  'task:openAttachment': 'task_open_attachment',

  // Note
  'note:create': 'note_create',
  'note:list': 'note_list',
  'note:get': 'note_get',
  'note:update': 'note_update',
  'note:delete': 'note_delete',
  'note:search': 'note_search',

  // Event
  'event:create': 'event_create',
  'event:list': 'event_list',
  'event:get': 'event_get',
  'event:update': 'event_update',
  'event:delete': 'event_delete',

  // Time entries
  'time_entry:list': 'time_entry_list',
  'time_entry:create': 'time_entry_create',
  'time_entry:update': 'time_entry_update',
  'time_entry:delete': 'time_entry_delete',

  // Knowledge Base
  'knowledgebase:create': 'knowledgebase_create',
  'knowledgebase:list': 'knowledgebase_list',
  'knowledgebase:update': 'knowledgebase_update',
  'knowledgebase:delete': 'knowledgebase_delete',
  'knowledgebase:listDocuments': 'knowledgebase_list_documents',
  'knowledgebase:addDocument': 'knowledgebase_add_document',
  'knowledgebase:updateDocument': 'knowledgebase_update_document',
  'knowledgebase:deleteDocument': 'knowledgebase_delete_document',
  'knowledgebase:query': 'knowledgebase_query',
  'knowledgebase:semanticSearch': 'knowledgebase_semantic_search',
  'knowledgebase:getDocumentContent': 'knowledgebase_get_document_content',
  'knowledgebase:generateDocument': 'knowledgebase_generate_document',
  'knowledgebase:writeLibraryFile': 'knowledgebase_write_library_file',
  'knowledgebase:listLibraryFiles': 'knowledgebase_list_library_files',
  'knowledgebase:uploadFile': 'knowledgebase_upload_file',

  // Assets (CEO + Librarian Pipeline)
  'asset:create': 'asset_create',
  'asset:get': 'asset_get',
  'asset:list': 'asset_list',
  'asset:delete': 'asset_delete',
  'asset:updateStatus': 'asset_update_status',
  'chunk:search': 'chunk_search',

  // Ingest Jobs
  'ingestJob:create': 'ingest_job_create',
  'ingestJob:get': 'ingest_job_get',
  'ingestJob:list': 'ingest_job_list',
  'ingestJob:cancel': 'ingest_job_cancel',

  // Doc Notes
  'docNotes:get': 'doc_notes_get',
  'docNotes:save': 'doc_notes_save',
  'docNotes:delete': 'doc_notes_delete',

  // Transmittal Register (schema v18 — proper table)
  'transmittal:create': 'transmittal_create',
  'transmittal:list': 'transmittal_list',
  'transmittal:get': 'transmittal_get',
  'transmittal:update': 'transmittal_update',
  'transmittal:delete': 'transmittal_delete',

  // Email Intelligence (schema v19 — proper table, migrated from notes)
  'emailIntel:create': 'email_intel_create',
  'emailIntel:list': 'email_intel_list',
  'emailIntel:get': 'email_intel_get',
  'emailIntel:update': 'email_intel_update',
  'emailIntel:delete': 'email_intel_delete',

  // Atlas Memory (schema v20 — proper table, migrated from notes)
  'atlasMemory:create': 'atlas_memory_create',
  'atlasMemory:list': 'atlas_memory_list',
  'atlasMemory:get': 'atlas_memory_get',
  'atlasMemory:update': 'atlas_memory_update',
  'atlasMemory:delete': 'atlas_memory_delete',

  // Meeting Minutes (schema v21 — proper table, migrated from notes)
  'meetingMinutes:create': 'meeting_minutes_create',
  'meetingMinutes:list': 'meeting_minutes_list',
  'meetingMinutes:get': 'meeting_minutes_get',
  'meetingMinutes:update': 'meeting_minutes_update',
  'meetingMinutes:delete': 'meeting_minutes_delete',

  // Risk Register
  'risk:create': 'risk_create',
  'risk:list': 'risk_list',
  'risk:update': 'risk_update',
  'risk:delete': 'risk_delete',

  // Submittal Register
  'submittal:create': 'submittal_create',
  'submittal:list': 'submittal_list',
  'submittal:update': 'submittal_update',
  'submittal:delete': 'submittal_delete',

  // Procurement (tendering) register (schema v22)
  'procurementPackage:create': 'procurement_package_create',
  'procurementPackage:list': 'procurement_package_list',
  'procurementPackage:get': 'procurement_package_get',
  'procurementPackage:update': 'procurement_package_update',
  'procurementPackage:delete': 'procurement_package_delete',
  'procurementBidder:create': 'procurement_bidder_create',
  'procurementBidder:list': 'procurement_bidder_list',
  'procurementBidder:get': 'procurement_bidder_get',
  'procurementBidder:update': 'procurement_bidder_update',
  'procurementBidder:delete': 'procurement_bidder_delete',

  // Design coordination (Samræming) register (schema v23)
  'coordinationMilestone:create': 'coordination_milestone_create',
  'coordinationMilestone:list': 'coordination_milestone_list',
  'coordinationMilestone:get': 'coordination_milestone_get',
  'coordinationMilestone:update': 'coordination_milestone_update',
  'coordinationMilestone:delete': 'coordination_milestone_delete',
  'coordinationInterface:create': 'coordination_interface_create',
  'coordinationInterface:list': 'coordination_interface_list',
  'coordinationInterface:get': 'coordination_interface_get',
  'coordinationInterface:update': 'coordination_interface_update',
  'coordinationInterface:delete': 'coordination_interface_delete',
  'coordinationReadiness:upsert': 'coordination_readiness_upsert',
  'coordinationReadiness:list': 'coordination_readiness_list',

  // Contact Registry (schema v17)
  'contact:create': 'contact_create',
  'contact:list': 'contact_list',
  'contact:get': 'contact_get',
  'contact:update': 'contact_update',
  'contact:delete': 'contact_delete',
  'contact:extractFromRegisters': 'contact_extract_from_registers',

  // Workflow Rules
  'rule:create': 'rule_create',
  'rule:list': 'rule_list',
  'rule:update': 'rule_update',
  'rule:delete': 'rule_delete',
  'rule:toggle': 'rule_toggle',
  'rule:record_trigger': 'rule_record_trigger',

  // Agent Questions (Atlas Asks user)
  'agent:questionSave': 'agent_question_save',
  'agent:questionListPending': 'agent_question_list_pending',
  'agent:questionAnswer': 'agent_question_answer',
  'agent:questionListAnswered': 'agent_question_list_answered',
  'agent:questionMarkExecuted': 'agent_question_mark_executed',

  // Telegram Bot
  'telegram:getStatus': 'telegram_get_status',
  'telegram:testToken': 'telegram_test_token',
  'telegram:start': 'telegram_start',
  'telegram:stop': 'telegram_stop',
  'telegram:sendPush': 'telegram_send_push',
  'telegram:getPushTarget': 'telegram_get_push_target',
  'telegram:sendApprovalRequest': 'telegram_send_approval_request',
  'telegram:drainApprovalResults': 'telegram_drain_approval_results',

  // Settings
  'settings:get': 'settings_get',
  'settings:update': 'settings_update',
  'settings:save': 'settings_update',

  // Search
  'search:global': 'search_global',
  'web:search': 'web_search',

  // Project utilities
  'project:export-doc': 'project_export_doc',

  // AI
  'ai:chat': 'ai_chat',
  'ai:getConversation': 'conversation_load',
  'ai:saveConversation': 'conversation_save',
  'ai:listConversations': 'conversation_list',
  'ai:clearConversation': 'conversation_delete',
  'ai:getProjectContext': 'ai_get_project_context',
  ollama_health_check: 'ollama_health_check',
  // User preferences
  user_preferences_get: 'user_preferences_get',
  user_preferences_save: 'user_preferences_save',
  // Ref tree cache (document structural analysis for context compression)
  ref_tree_save: 'ref_tree_save',
  ref_tree_load: 'ref_tree_load',
  ref_tree_delete: 'ref_tree_delete',
  'ai:ollama_request': 'ai_ollama_request',
  ai_stream_chat: 'ai_stream_chat', // Streaming command (no colon - direct name)
  'log:getContent': 'get_log_content', // Log viewer

  // Checkpoint 2b-3B0-N2B — read-only native acceptance status. Establishes the
  // renderer's startup state machine (see lib/acceptanceMode.ts). No argument is
  // sent, so it can never set the mode.
  'acceptance:modeStatus': 'acceptance_mode_status',

  // RFI (Request For Information) system
  'rfi:list': 'rfi_list',
  'rfi:create': 'rfi_create',
  'rfi:get': 'rfi_get',
  'rfi:update': 'rfi_update',
  'rfi:delete': 'rfi_delete',

  // Change Order commands
  'co:list': 'co_list',
  'co:get': 'co_get',
  'co:create': 'co_create',
  'co:update': 'co_update',
  'co:delete': 'co_delete',

  // Living Project Brief persistence
  project_brief_save: 'project_brief_save',
  project_brief_load: 'project_brief_load',

// File operations
    // 'file:analyze' / 'file:read' / 'file:save' and 'db:query' / 'db:execute'
    // were removed with their Rust commands (3.64.1): unvalidated passthroughs
    // with no caller. The channel map is the app's advertised surface, so an
    // entry here must not outlive the guard on the other side.
   'dialog:openFile': 'dialog_open_file',
   'dialog:parseAndUploadFile': 'dialog_parse_and_upload_file',
   'dialog:openFolder': 'dialog_open_folder',
   // Direct fs commands (used by photo documentation service)
   fs_read: 'fs_read',
   fs_write: 'fs_write',
   fs_list: 'fs_list',
   fs_delete: 'fs_delete',
     // System file operations (user folder access)
     system_fs_read: 'system_fs_read',
     system_fs_read_text: 'system_fs_read_text',
     system_fs_write: 'system_fs_write',
     system_fs_write_text: 'system_fs_write_text',
     system_fs_list: 'system_fs_list',
     system_fs_delete: 'system_fs_delete',
     system_fs_mkdir: 'system_fs_mkdir',
     system_fs_exists: 'system_fs_exists',

  // Database (low-level) — removed with `db_query`/`db_execute` (3.64.1); see
  // the note above. Use a domain command.

  // Site photos (v27) — records left localStorage so they land in a backup
  'sitePhoto:sync': 'site_photo_sync',
  'sitePhoto:list': 'site_photo_list',

  // Durable renderer state (v28) — records that were localStorage-only
  'appState:set': 'app_state_set',
  'appState:get': 'app_state_get',

  // Automatic backups
  'backup:status': 'backup_status',
  'backup:runNow': 'backup_run_now',

  // One-assistant bridge: Rust hands a tool call to the renderer executor
  'bridge:toolResult': 'renderer_tool_result',
  'bridge:setToolCatalog': 'set_tool_catalog',
  // Stage 4 — the renderer's reply to one claim-verification request.
  'bridge:claimVerifyResult': 'renderer_claim_verify_result',
  // v3.79.20 — the renderer's reply to one headless operator Atlas turn.
  'bridge:turnResult': 'renderer_turn_result',

  // Backup/Export
  'export:backup': 'export_backup',
  'import:backup': 'import_backup',

  // Time Tracking
  'timeEntry:create': 'time_entry_create',
  'timeEntry:list': 'time_entry_list',
  'timeEntry:update': 'time_entry_update',
  'timeEntry:delete': 'time_entry_delete',
  'timeEntry:summary': 'time_summary',

  // Cost Estimates
  'costEstimate:create': 'cost_estimate_create',
  'costEstimate:list': 'cost_estimate_list',
  'costEstimate:get': 'cost_estimate_get',
  'costEstimate:update': 'cost_estimate_update',
  'costEstimate:delete': 'cost_estimate_delete',
  'costEstimate:saveToNotebook': 'cost_estimate_save_to_notebook',

  // Analytics
  'analytics:create': 'analytics_create',
  'analytics:list': 'analytics_list',
  'analytics:get': 'analytics_get',
  'analytics:calculateVariance': 'analytics_calculate_variance',
  // Performance Metrics
  'performance:create': 'performance_metric_create',
  'performance:list': 'performance_metric_list',
  'performance:analytics': 'performance_metric_analytics',
  'performance:health': 'performance_metric_health_check',

  // AI Performance Monitoring
  'ai:performanceCreate': 'ai_performance_create',
  'ai:performanceList': 'ai_performance_list',
  'ai:performanceAnalytics': 'ai_performance_analytics',
  'ai:availableModels': 'available_models_list',
  'ai:modelHealth': 'model_health_check',

  // Embeddings (RAG persistence) — snake_case passthrough works but explicit is safer
  embedding_upsert_batch: 'embedding_upsert_batch',
  embedding_get_by_source: 'embedding_get_by_source',
  embedding_get_all: 'embedding_get_all',
  embedding_delete_by_source: 'embedding_delete_by_source',
  embedding_clear_all: 'embedding_clear_all',

  // Background job system
  'job:create': 'job_create',
  'job:get': 'job_get',
  'job:list': 'job_list',

  // AI telemetry
  'ai:telemetryAppend': 'ai_telemetry_append',
  'ai:telemetryStats': 'ai_telemetry_stats',

  // llama.cpp backend health check
  'ai:llamacppHealth': 'llamacpp_health_check',

  // AI Operations Log (Phase 1: Undo)
  'ai:opLogAppend': 'ai_op_log_append',
  'ai:opLogList': 'ai_op_log_list',
  'ai:opLogGetRecent': 'ai_op_log_get_recent',
  'ai:opLogUndo': 'ai_op_log_undo',

  // Note embedding incremental update (Phase 6B)
  'note:updateEmbedding': 'note_update_embedding',

  // Project health history
  'project_health_history_record': 'project_health_history_record',
  'project_health_history_get': 'project_health_history_get',

  // Backend-aware non-streaming text chat (respects AI_BACKEND = llama.cpp)
  'ai_text_chat_blocking': 'ai_text_chat_blocking',

  // Scaffold session & template commands — must be explicit to avoid
  // the isCreate heuristic (scaffold_create_session contains "_create"
  // but does NOT expect the { data: ... } wrapper)
  'scaffold:createSession': 'scaffold_create_session',
  'scaffold:getSession': 'scaffold_get_session',
  'scaffold:listSessions': 'scaffold_list_sessions',
  'scaffold:updateSession': 'scaffold_update_session',
  'scaffold:discardSession': 'scaffold_discard_session',
  'scaffold:saveTemplate': 'scaffold_save_template',
  'scaffold:listTemplates': 'scaffold_list_templates',
};

/**
 * Transform Electron channel name to Tauri command name
 */
function transformChannel(channel: string): string {
  return (
    channelMap[channel] ||
    channel
      .replace(':', '_')
      .replace(/([A-Z])/g, '_$1')
      .toLowerCase()
  );
}

/**
 * Tauri invoke wrapper that mimics Electron's IPC interface
 */
async function tauriInvoke<T>(channel: string, data?: unknown): Promise<T> {
  const command = transformChannel(channel);

  if (!invokeHandle) {
    // One final check if it appeared
    if (!initTauriHandles()) {
      console.warn(`[TauriAdapter] Tauri not available for ${command}, falling back to mock...`);
      // Check if (window as any).electron exists (it should if we are here and not in Tauri)
      if ((window as any).electron && (window as any).electron.invoke !== tauriInvoke) {
        return (window as any).electron.invoke(channel, data);
      }
      throw new Error(`Tauri not available and no fallback for command: ${command}`);
    }
  }

  try {
    let args: Record<string, unknown> = {};

    if (data !== undefined) {
      if (typeof data === 'object' && data !== null) {
        const dataObj = data as Record<string, unknown>;

        // _add_document behaves like _create — Rust expects { data: {...} } wrapper
        // But scaffold_create_session does NOT — it expects { sessionData: {...} } directly
        // rule_create / rule_update take a `rule` arg (not `data`) — caller passes { rule: {...} }
        const isCreateException =
          command === 'scaffold_create_session' ||
          command === 'rule_create' ||
          command === 'rule_update';
        const isCreate = !isCreateException && (command.includes('_create') || command.includes('_add_document'));
        const isUpdate = command.includes('_update');
        const isSettings = command.includes('settings_');
        const isDialog = command.startsWith('dialog_');
        const isConversation = command.startsWith('conversation_');

        if (isDialog && !('data' in dataObj)) {
          args = { data: dataObj };
        } else if (isConversation && !('data' in dataObj)) {
          args = { data: dataObj };
        } else if (isCreate && !('data' in dataObj)) {
          args = { data };
        } else if (isSettings) {
          args = { data: dataObj };
        } else if (isUpdate && 'id' in dataObj && 'data' in dataObj) {
          args = dataObj;
        } else {
          args = dataObj;
          // Map camelCase to snake_case for specific keys
          if (args.projectId) args.project_id = args.projectId;
          if (args.packageId) args.package_id = args.packageId;
          if (args.taskId) args.task_id = args.taskId;
          if (args.knowledgeBaseId) args.knowledge_base_id = args.knowledgeBaseId;
          if (args.docId) args.doc_id = args.docId;
          if (args.dueDate) args.due_date = args.dueDate;
          if (args.createdAt) args.created_at = args.createdAt;
          if (args.updatedAt) args.updated_at = args.updatedAt;
          if (args.completedAt !== undefined) args.completed_at = args.completedAt;
          if (args.allDay !== undefined) args.all_day = args.allDay;
          if (args.sortOrder !== undefined) args.sort_order = args.sortOrder;
          if (args.kanbanColumn) args.kanban_column = args.kanbanColumn;
          if (args.estimatedHours !== undefined) args.estimated_hours = args.estimatedHours;
          if (args.actualHours !== undefined) args.actual_hours = args.actualHours;
          if (args.systemPrompt) args.system_prompt = args.systemPrompt;
          if (args.streamId) args.stream_id = args.streamId;
          if (args.numPredict !== undefined) args.num_predict = args.numPredict;
          if (args.keepAlive !== undefined) args.keep_alive = args.keepAlive;
          if (args.repeatPenalty !== undefined) args.repeat_penalty = args.repeatPenalty;
          if (args.topP !== undefined) args.top_p = args.topP;
          if (args.topK !== undefined) args.top_k = args.topK;
          // Ref-tree fields: Tauri renames snake_case params to camelCase, so pass camelCase through as-is
        }
      } else {
        const cmdLower = command.toLowerCase();
        if (
          cmdLower.includes('get') ||
          cmdLower.includes('delete') ||
          cmdLower.includes('summarize') ||
          cmdLower.includes('list_documents') ||
          cmdLower.includes('load')
        ) {
          args = { id: data };
        } else if (cmdLower.includes('server_status') || cmdLower.includes('stop_server')) {
          args = { name: data };
        } else if (cmdLower.includes('search') || cmdLower.includes('query')) {
          args = { query: data };
        } else {
          args = { data };
        }
      }
    }

    console.log(`[TauriAdapter] Invoking ${command} with args:`, redactIpcArgsForLog(args));
    return await invokeHandle!<T>(command, args);
  } catch (error) {
    console.error(`[TauriAdapter] Command failed: ${command}`, error);
    throw error;
  }
}

/**
 * Tauri event listener wrapper
 */
async function tauriListen<T>(
  event: string,
  handler: (event: { payload: T }) => void
): Promise<() => void> {
  if (!listenHandle) {
    initTauriHandles();
  }

  if (listenHandle) {
    return listenHandle(event, handler);
  }

  console.warn(`[TauriAdapter] listen() called but Tauri not available`);
  return () => {};
}

/**
 * Event listener registry for browser-side events
 */
const eventListeners = new Map<string, Set<(...args: unknown[]) => void>>();

function on(channel: string, callback: (...args: unknown[]) => void): void {
  if (!eventListeners.has(channel)) {
    eventListeners.set(channel, new Set());
  }
  eventListeners.get(channel)!.add(callback);
}

function off(channel: string, callback: (...args: unknown[]) => void): void {
  eventListeners.get(channel)?.delete(callback);
}

/**
 * The compatibility shim exposed to the window object
 */
export const tauriAdapter = {
  invoke: tauriInvoke,
  listen: tauriListen,
  on,
  off,
  platform: 'tauri',
  versions: {
    node: 'N/A',
    chrome: 'N/A',
    electron: 'N/A',
    tauri: '2.x',
  },
};

/**
 * Robustly ensures the Tauri adapter is initialized
 * Waits for (window as any).__TAURI__ with a timeout and retries
 */
export async function ensureTauriAdapter(timeoutMs: number = 5000): Promise<boolean> {
  if (typeof window === 'undefined') return false;

  // Check if already available
  if (initTauriHandles()) {
    (window as any).electron = tauriAdapter;
    return true;
  }

  // Wait for it with retries
  return new Promise((resolve) => {
    const start = Date.now();
    let attempts = 0;
    const maxAttempts = 3;

    const interval = setInterval(() => {
      attempts++;

      if (initTauriHandles()) {
        clearInterval(interval);
        (window as any).electron = tauriAdapter;
        console.log(
          `[TauriAdapter] Initialized after ${Date.now() - start}ms (attempt ${attempts})`
        );
        resolve(true);
      } else if (attempts >= maxAttempts || Date.now() - start > timeoutMs) {
        clearInterval(interval);
        const elapsed = Date.now() - start;
        console.warn(
          `[TauriAdapter] Failed to initialize Tauri API after ${elapsed}ms and ${attempts} attempts. Using browser/mock mode.`
        );
        // We still attach the adapter, but it will fall back to mock calls if available
        (window as any).electron = tauriAdapter;
        resolve(false);
      }
    }, 100); // Check every 100ms instead of 50ms for less CPU usage
  });
}
