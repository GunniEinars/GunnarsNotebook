// Core domain types used throughout the application
import type {
  Task as TaskWire,
  Project as ProjectWire,
  Note as NoteWire,
  CalendarEvent as CalendarEventWire,
  KnowledgeBase as KnowledgeBaseWire,
  KnowledgeBaseDocument as KnowledgeBaseDocumentWire,
  TimeEntry as TimeEntryWire,
} from '../../renderer/lib/bindings';

export type ProjectType = 'construction' | 'software' | 'general' | 'research' | 'design';
/**
 * These two unions must describe what a stored row can actually hold.
 *
 * Both had drifted from the vocabularies that own them:
 *
 *   ProjectStatus  declared only the HYPHEN `on-hold`, but `run_migrations`
 *                  ends with an unconditional
 *                  `UPDATE projects SET status='on_hold' WHERE status='on-hold'`
 *                  that runs on every boot — so the underscore is what a row
 *                  settles on, and the type named a value no project keeps.
 *                  `cancelled` was missing outright, though Atlas can set it.
 *   TaskStatus     omitted `archived`, which `taskStatus.ts` treats as a real
 *                  terminal status — the one that lets work be shelved without
 *                  being falsely counted as completed.
 *
 * A type that under-describes its data is not merely untidy: it invites an
 * exhaustive `switch` or `Record<Status, …>` that silently has no arm for the
 * real value. `registerStatusParity.test.ts` holds these to the vocabularies.
 *
 * The legacy `on-hold` spelling is kept deliberately — a row written since the
 * last boot can still carry it, and both spellings render.
 */
export type ProjectStatus =
  | 'planning'
  | 'active'
  | 'on_hold'
  | 'on-hold'
  | 'completed'
  | 'archived'
  | 'cancelled';
export type TaskStatus = 'todo' | 'in-progress' | 'review' | 'blocked' | 'done' | 'archived';
export type TaskPriority = 'low' | 'medium' | 'high' | 'critical' | 'urgent';
export type EventType = 'meeting' | 'deadline' | 'milestone' | 'reminder' | 'other';
export type DocumentType = 'pdf' | 'docx' | 'xlsx' | 'presentation' | 'image' | 'other';
export type CalculationType = 'budget' | 'materials' | 'timeline' | 'resources' | 'custom';
export type KnowledgeSourceType = 'document' | 'note' | 'url' | 'file' | 'conversation';

// Derived from the ts-rs–generated wire type (Rust Project = source of truth).
// Timestamps are `number` (ms); type/status narrowed to enums, metadata refined.
export interface Project extends Omit<ProjectWire, 'type' | 'status' | 'metadata' | 'projectNr'> {
  type: ProjectType;
  status: ProjectStatus;
  metadata: Record<string, unknown>;
  projectNr?: string; // Project number e.g. "19237-004"
}

export interface TaskAttachment {
  name: string;
  storedPath: string;
  type: string;
  size: number;
}

// Derived from the ts-rs–generated wire type (Rust Task = source of truth). Timestamps
// are `number` (ms) to match the runtime JSON; status/priority narrowed to enums and
// metadata refined. A Rust field rename/retype now fails compilation here.
export interface Task extends Omit<TaskWire, 'status' | 'priority' | 'metadata'> {
  status: TaskStatus;
  priority: TaskPriority;
  metadata?: { attachments?: TaskAttachment[]; [key: string]: unknown };
}

export interface NoteImage {
  id: string;
  name: string;
  mimeType: string;
  dataUrl: string;
}

// Derived from the ts-rs–generated wire type (Rust Note = source of truth).
// Timestamps are `number` (ms); linkedEntities/metadata refined to their UI shapes.
export interface Note extends Omit<NoteWire, 'linkedEntities' | 'metadata'> {
  linkedEntities: LinkedEntity[];
  metadata?: { images?: NoteImage[]; [key: string]: unknown };
}

export interface LinkedEntity {
  type: 'project' | 'task' | 'note' | 'document' | 'event';
  id: string;
  name: string;
}

export type ToolName =
  | 'create_project'
  | 'list_projects'
  | 'update_project'
  | 'get_project'
  | 'delete_project'
  | 'create_task'
  | 'list_tasks'
  | 'update_task'
  | 'delete_task'
  | 'create_note'
  | 'list_notes'
  | 'update_note'
  | 'search_notes'
  | 'delete_note'
  | 'create_event'
  | 'list_events'
  | 'update_event'
  | 'delete_event'
  | 'list_knowledge_bases'
  | 'search_knowledge_base'
  | 'link_knowledge_base_to_project'
  | 'global_search'
  | 'analyze_file'
  | 'web_search'
  | 'get_project_context'
  | 'scaffold_project_comprehensive'
  | 'refine_scaffold'
  | string;

export interface ToolCall {
  id?: string;
  name: ToolName;
  args: Record<string, any>;
  /**
   * Metadata from the tool's ACTUAL result, when this ToolCall is reporting
   * something that already ran (e.g. AgentResponse.toolCalls) rather than
   * requesting an execution. Lets a UI consumer react to what happened —
   * e.g. open the scaffold review modal — without re-invoking the tool to
   * find out. See EnhancedChatPanel: re-running toolExecutor.execute() on
   * every entry in finalResponse.toolCalls duplicated every mutation the
   * turn had already made (proven live: one "create a project" chat
   * message produced two projects).
   */
  resultMetadata?: Record<string, any>;
  /**
   * The tool's own result text, for a READ-ONLY call only. Presentation-only:
   * the model already received this text inside the turn (and persists through
   * the same channels it always did), and this field changes none of that. It
   * exists so the chat can render a long listing as a compact, expandable
   * summary (`ToolCallSummary`) instead of dumping every row into the assistant
   * message body — see `lib/toolResultPresentation.ts`. Never set for a write:
   * a write's receipt is the confirmation, and there is nothing to collapse.
   */
  resultContent?: string;
}

export interface SearchResult {
  type: 'project' | 'task' | 'note' | 'event' | 'document';
  id: string;
  title: string;
  description?: string;
  projectId?: string;
  relevance: number;
}

export interface ProjectContext {
  project: {
    id: string;
    name: string;
    description: string;
    type: string;
    status: string;
    budget: number | null;
  };
  tasks: {
    id: string;
    title: string;
    status: string;
    priority: string;
    description: string;
  }[];
  notes: {
    id: string;
    title: string;
    preview: string;
  }[];
  events: {
    id: string;
    title: string;
    date: Date | number;
    type: string;
  }[];
  knowledgeBases: {
    id: string;
    name: string;
    description: string;
  }[];
  taskSummary: {
    total: number;
    todo: number;
    inProgress: number;
    done: number;
  };
}

export interface KnowledgeSource {
  id: string;
  projectId: string | null;
  name: string;
  type: KnowledgeSourceType;
  content: string;
  summary: string | null;
  metadata: Record<string, unknown>;
  wordCount: number;
  createdAt: Date;
  updatedAt: Date;
}

// Derived from the ts-rs–generated wire type (Rust CalendarEvent = source of truth).
// Timestamps are `number` (ms); type/recurrence narrowed, plus a UI-only flag.
export interface CalendarEvent extends Omit<CalendarEventWire, 'type' | 'recurrence'> {
  type: EventType;
  recurrence: RecurrenceRule | null;
  /** Set to true on client-generated virtual recurrence instances — never persisted to DB */
  isVirtualRecurrence?: boolean;
}

// Derived from ts-rs–generated wire types (Rust = source of truth; timestamps `number`).
export interface KnowledgeBase extends KnowledgeBaseWire {}

export interface KnowledgeBaseDocument extends Omit<KnowledgeBaseDocumentWire, 'metadata'> {
  metadata?: Record<string, any>;
}

// Time Tracking Types (Phase 1.2)
// Derived from the ts-rs–generated wire type (Rust TimeEntry = source of truth; timestamps `number`).
export interface TimeEntry extends TimeEntryWire {}

export interface TimeEntryCreate {
  projectId?: string | null;
  taskId?: string | null;
  userName: string;
  description?: string;
  startTime: Date;
  endTime?: Date | null;
  durationMinutes?: number;
  billable?: boolean;
  hourlyRate?: number | null;
}

export interface TimeEntryUpdate {
  description?: string;
  endTime?: Date | null;
  durationMinutes?: number;
  billable?: boolean;
  hourlyRate?: number | null;
}

export interface TimeSummary {
  projectId: string;
  totalMinutes: number;
  totalCost: number;
  billableMinutes: number;
  nonBillableMinutes: number;
  entries: TimeEntry[];
  byUser: Record<string, { minutes: number; cost: number }>;
  byTask: Record<string, { minutes: number; cost: number }>;
}

export interface RecurrenceRule {
  frequency: 'daily' | 'weekly' | 'monthly' | 'yearly';
  interval: number;
  endDate: Date | null;
  count: number | null;
  byWeekday: number[] | null;
  byMonthDay: number[] | null;
}

export interface Calculation {
  id: string;
  projectId: string;
  name: string;
  description: string;
  type: CalculationType;
  formula: string;
  variables: Record<string, number>;
  result: number | null;
  unit: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface Document {
  id: string;
  projectId: string;
  name: string;
  type: DocumentType;
  path: string;
  size: number;
  metadata: Record<string, unknown>;
  generatedBy: 'ai' | 'user' | 'import';
  version: number;
  parentId: string | null; // For version control
  createdAt: Date;
  updatedAt: Date;
}

export interface AIConversation {
  id: string;
  projectId: string | null;
  title: string;
  messages: AIMessage[];
  context: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

export interface AIMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: Date;
  metadata?: Record<string, unknown>;
}

export interface Milestone {
  id: string;
  projectId: string;
  name: string;
  description: string;
  dueDate: Date;
  status: 'pending' | 'completed';
  completedAt: Date | null;
  dependencies: string[]; // Task IDs that must be completed
  createdAt: Date;
  updatedAt: Date;
}

export interface KanbanBoard {
  id: string;
  projectId: string;
  name: string;
  columns: KanbanColumn[];
  createdAt: Date;
  updatedAt: Date;
}

export interface KanbanColumn {
  id: string;
  name: string;
  color: string;
  wipLimit: number | null;
  sortOrder: number;
}

export interface Dashboard {
  id: string;
  projectId: string | null;
  name: string;
  widgets: DashboardWidget[];
  layout: LayoutConfig;
  createdAt: Date;
  updatedAt: Date;
}

export interface DashboardWidget {
  id: string;
  type: 'chart' | 'metric' | 'list' | 'calendar' | 'progress' | 'custom';
  title: string;
  config: Record<string, unknown>;
  position: { x: number; y: number; w: number; h: number };
}

export interface LayoutConfig {
  columns: number;
  rowHeight: number;
  breakpoints: Record<string, number>;
}

export interface Export {
  id: string;
  type: 'json' | 'pdf' | 'excel' | 'backup';
  projectId: string | null;
  path: string;
  size: number;
  createdAt: Date;
}

export type AIProvider = 'ollama' | 'openrouter' | 'hybrid';

export interface AgentConfig {
  name: string;
  role: 'classifier' | 'assistant' | 'reasoner' | 'manager';
  modelPath: string;
  baseUrl: string; // Port for llama-server
  threads: number;
  temperature: number;
  contextSize: number;
}

export interface AppSettings {
  theme: 'light' | 'dark' | 'system';
  aiProvider: AIProvider;
  anthropicApiKey: string | null;
  openaiApiKey: string | null;
  autoSave: boolean;
  autoSaveInterval: number; // minutes
  defaultProjectType: ProjectType;
  dateFormat: string;
  timeFormat: '12h' | '24h';
  language: string;
  backupEnabled: boolean;
  backupFrequency: 'daily' | 'weekly' | 'monthly';
  backupLocation: string | null;
  ollamaEnabled?: boolean;
  strictLocalMode?: boolean;
}

// =====================================================
// FINANCE & DELIVERABLES TYPES (2026-03-16)
// =====================================================

export type FinanceRiskStatus = 'healthy' | 'warning' | 'critical' | 'needs-input';

export interface ProjectFinanceRow {
  id: string;
  projectId: string;
  code: string | null;
  name: string;
  division: string | null;
  phase: string | null;
  sortOrder: number;
  budgetHours: number;
  actualHours: number;
  progressPercent: number;
  ownerUserId: string | null;
  targetDate: Date | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
  // Computed fields (not stored, calculated on read)
  budgetRatioPercent?: number;
  earnedHours?: number;
  cpi?: number;
  eacHours?: number;
  varianceHours?: number;
  remainingForecastHours?: number;
  riskStatus?: FinanceRiskStatus;
}

export interface ProjectFinanceRowCreate {
  projectId: string;
  code?: string;
  name: string;
  division?: string;
  phase?: string;
  sortOrder?: number;
  budgetHours?: number;
  actualHours?: number;
  progressPercent?: number;
  ownerUserId?: string;
  targetDate?: Date;
  notes?: string;
}

export interface ProjectFinanceRowUpdate {
  code?: string;
  name?: string;
  division?: string;
  phase?: string;
  sortOrder?: number;
  budgetHours?: number;
  actualHours?: number;
  progressPercent?: number;
  ownerUserId?: string;
  targetDate?: Date;
  notes?: string;
}

export interface FinanceRowSummary {
  totalBudgetHours: number;
  totalActualHours: number;
  budgetRatioPercent: number;
  weightedProgress: number;
  weightedCpi: number;
  totalEacHours: number;
  totalVarianceHours: number;
  riskRowCount: number;
  healthyCount: number;
  warningCount: number;
  criticalCount: number;
  rowCount?: number;
}

// Deliverable Types
export type DeliverableType =
  | 'drawing'
  | 'drawing_package'
  | 'report'
  | 'memo'
  | 'model_bim'
  | 'specification'
  | 'estimate'
  | 'schedule_package'
  | 'permit_package'
  | 'review_response'
  | 'meeting_output'
  | 'other';

/**
 * Deliverable statuses as a const array, so `toolSchemas.ts` can derive its
 * enum from the vocabulary instead of retyping it. Every register whose list
 * was retyped by hand had drifted — see `renderer/lib/registerStatus.ts`.
 */
export const DELIVERABLE_STATUSES = [
  'planned',
  'in_progress',
  'internal_review',
  'external_review',
  'revision_required',
  'approved',
  'delivered',
  'cancelled',
] as const;
export type DeliverableStatus = (typeof DELIVERABLE_STATUSES)[number];

export type DeliverablePriority = 'low' | 'medium' | 'high' | 'critical';
export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

export interface ProjectDeliverable {
  id: string;
  projectId: string;
  financeRowId: string | null;
  code: string | null;
  title: string;
  description: string | null;
  type: DeliverableType;
  division: string | null;
  phase: string | null;
  status: DeliverableStatus;
  priority: DeliverablePriority;
  plannedStart: number | null;   // timestamp
  plannedDue: number | null;      // timestamp
  actualCompletedAt: number | null;  // timestamp
  ownerUserId: string | null;
  plannedHours: number;
  actualHours: number;
  revisionCount: number;
  approvalStatus: ApprovalStatus;
  notes: string | null;
  metadataJson: string | null;
  createdAt: Date;
  updatedAt: Date;
  // Linked counts (computed)
  linkedTasksCount?: number;
  linkedNotesCount?: number;
  linkedDocsCount?: number;
}

export interface ProjectDeliverableCreate {
  projectId: string;
  financeRowId?: string;
  code?: string;
  title: string;
  description?: string;
  type: DeliverableType;
  division?: string;
  phase?: string;
  status?: DeliverableStatus;
  priority?: DeliverablePriority;
  plannedStart?: number;  // timestamp
  plannedDue?: number;     // timestamp
  ownerUserId?: string;
  plannedHours?: number;
  actualHours?: number;
  notes?: string;
  metadataJson?: string;
}

export interface ProjectDeliverableUpdate {
  financeRowId?: string;
  code?: string;
  title?: string;
  description?: string;
  type?: DeliverableType;
  division?: string;
  phase?: string;
  status?: DeliverableStatus;
  priority?: DeliverablePriority;
  plannedStart?: number;  // timestamp
  plannedDue?: number;     // timestamp
  actualCompletedAt?: number;  // timestamp
  ownerUserId?: string;
  plannedHours?: number;
  actualHours?: number;
  revisionCount?: number;
  approvalStatus?: ApprovalStatus;
  notes?: string;
  metadataJson?: string;
}

export interface DeliverableSummary {
  total: number;
  planned: number;
  inProgress: number;
  internalReview: number;
  externalReview: number;
  revisionRequired: number;
  approved: number;
  delivered: number;
  cancelled: number;
  overdue: number;
  overHours: number;
  revisionsPending: number;
}

// Link types
export interface DeliverableTaskLink {
  id: string;
  deliverableId: string;
  taskId: string;
  createdAt: Date;
}

export interface DeliverableNoteLink {
  id: string;
  deliverableId: string;
  noteId: string;
  createdAt: Date;
}

export interface DeliverableDocumentLink {
  id: string;
  deliverableId: string;
  documentId: string;
  createdAt: Date;
}

export interface FinanceRowNoteLink {
  id: string;
  financeRowId: string;
  noteId: string;
  createdAt: Date;
}

// =====================================================

export interface OllamaHealthStatus {
  healthy: boolean;
  modelLoaded: boolean;
  availableModels: string[];
}

// IPC Channel types for Electron communication
export interface SystemValidationResult {
  sufficient: boolean;
  totalMemoryGB?: number;
  freeMemoryGB?: number;
  warnings: string[];
  recommendations: string[];
  platform?: string;
  arch?: string;
}

export interface IpcChannels {
  // Database operations
  'db:query': { input: { sql: string; params: unknown[] }; output: unknown[] };
  'db:execute': { input: { sql: string; params: unknown[] }; output: { changes: number } };

  // Native file dialog operations
  'dialog:openFile': {
    input: { title?: string; filters?: { name: string; extensions: string[] }[]; multiSelections?: boolean } | void;
    output: {
      canceled: boolean;
      filePaths: string[];
      files?: { path: string; name: string; extension: string }[];
    };
  };
  'dialog:parseAndUploadFile': {
    input: { knowledgeBaseId: string; filePath: string };
    output: KnowledgeBaseDocument;
  };

  // File operations
  'file:analyze': { input: string; output: string };
  'web:search': { input: string; output: string };

  // Project operations
  'project:create': { input: Partial<Project>; output: Project };
  'project:update': { input: { id: string; data: Partial<Project> }; output: Project };
  'project:delete': { input: string; output: void };
  'project:get': { input: string; output: Project | null };
  'project:list': { input: void; output: Project[] };
  'project:summarize': { input: string; output: { project: any; taskCount: number; tasks: any[]; noteCount: number; notes: any[]; eventCount: number; events: any[] } };
  'project:export-doc': { input: { projectId: string; format: 'docx' | 'pdf'; template?: string }; output: { success?: boolean; cancelled?: boolean; path?: string } };
  'project:linkKnowledgeBase': { input: { projectId: string; knowledgeBaseId: string }; output: { success: boolean } };
  'project:unlinkKnowledgeBase': { input: { projectId: string; knowledgeBaseId: string }; output: { success: boolean } };
  'project:getLinkedKnowledgeBases': { input: string; output: (KnowledgeBase & { documentCount: number })[] };

  // Task operations
  'task:create': { input: Partial<Task>; output: Task };
  'task:update': { input: { id: string; data: Partial<Task> }; output: Task };
  'task:delete': { input: string; output: void };
  'task:get': { input: string; output: Task | null };
  'task:list': { input: { projectId?: string }; output: Task[] };

  // Note operations
  'note:create': { input: Partial<Note>; output: Note };
  'note:update': { input: { id: string; data: Partial<Note> }; output: Note };
  'note:delete': { input: string; output: void };
  'note:get': { input: string; output: Note | null };
  'note:list': { input: { projectId?: string }; output: Note[] };
  'note:search': { input: string; output: Note[] };

  // AI operations
  'ai:chat': {
    input: { message: string; systemPrompt?: string; context?: Record<string, unknown> };
    output: string | { response: string; toolCalls?: ToolCall[]; model: string; fromCache?: boolean };
  };
  'ai:chatWithContext': {
    input: { message: string; projectId?: string; contextMode?: 'quick' | 'project' | 'deep' };
    output: string | { response: string; toolCalls?: ToolCall[]; model: string; fromCache?: boolean; contextMode?: string };
  };
  'ai:getProjectContext': { input: string; output: ProjectContext | null };
  'ai:generate-tasks': { input: { projectId: string; prompt: string }; output: Task[] };
  'ai:analyze-project': { input: string; output: { insights: string; recommendations: string[] } };
  'ai:getConversation': { input: string; output: any };
  'ai:saveConversation': { input: any; output: boolean };
  'ai:listConversations': { input: string | void; output: any[] };
  'ai:generate-document': {
    input: { projectId: string; type: string; prompt: string };
    output: Document;
  };

  // Search
  'search:global': { input: string; output: SearchResult[] };

  // File operations
  'file:save': { input: { path: string; content: string | Buffer }; output: void };
  'file:read': { input: string; output: string | Buffer };
  'file:delete': { input: string; output: void };
  'file:open-dialog': { input: { filters?: unknown[] }; output: string | null };
  'file:save-dialog': { input: { defaultPath?: string }; output: string | null };

  // Export operations
  'export:json': { input: { projectId: string | null }; output: string };
  'export:pdf': { input: { projectId: string; content: string }; output: string };
  'export:backup': { input: void; output: { success: boolean; path?: string; reason?: string } };

  // Settings
  'settings:get': { input: void; output: AppSettings };
  'settings:update': { input: Partial<AppSettings>; output: AppSettings };
  'settings:save': { input: Partial<AppSettings>; output: AppSettings };

  // Event/Calendar operations
  'event:create': { input: Partial<CalendarEvent>; output: CalendarEvent };
  'event:update': { input: { id: string; data: Partial<CalendarEvent> }; output: CalendarEvent };
  'event:delete': { input: string; output: void };
  'event:get': { input: string; output: CalendarEvent | null };
  'event:list': { input: { projectId?: string } | void; output: CalendarEvent[] };

  // Knowledge base operations
  // Knowledge Base
  'knowledgebase:create': { input: { name: string; description: string }; output: KnowledgeBase };
  'knowledgebase:list': { input: void; output: KnowledgeBase[] };
  'knowledgebase:delete': { input: string; output: boolean };
  'knowledgebase:deleteDocument': { input: string; output: boolean };
  'knowledgebase:listDocuments': { input: string; output: KnowledgeBaseDocument[] };
  'knowledgebase:query': { input: { knowledgeBaseId?: string; query: string }; output: { answer: string; sources: string[] } };
  'knowledgebase:addDocument': { input: { knowledgeBaseId: string; name: string; content: string; type: string }; output: KnowledgeBaseDocument };
  'knowledgebase:uploadFile': { input: { knowledgeBaseId: string; filePath: string; name: string; type?: string; content?: string }; output: KnowledgeBaseDocument };
  'knowledgebase:generateDocument': { input: { title: string; content: string; format: 'pdf' | 'docx' | 'xlsx' }; output: { success: boolean; path?: string; cancelled?: boolean } };

  // Data export
  'data:export': { input: void; output: void };

  // Ollama integration
  'ollama:checkHealth': { input: void; output: OllamaHealthStatus };
  'ollama:listModels': { input: void; output: string[] };
  'ollama:validateSystem': { input: void; output: SystemValidationResult };
}

// Utility types
export type IpcChannel = keyof IpcChannels;
export type IpcInput<T extends IpcChannel> = IpcChannels[T]['input'];
export type IpcOutput<T extends IpcChannel> = IpcChannels[T]['output'];
