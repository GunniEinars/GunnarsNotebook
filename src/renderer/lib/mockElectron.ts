// Mock Electron IPC for browser development mode
// This allows the app to run in a browser without Electron

import type { Project, Task, Note, CalendarEvent, KnowledgeBase, AppSettings, AIProvider } from '@/shared/types';
import { generateDocumentInBrowser } from './browserDocGenerator';
import { isCompletedTask } from './taskStatus';

// In-memory storage for development, initialized from localStorage if available
const DEFAULT_STORAGE = {
  projects: [] as Project[],
  tasks: [] as Task[],
  notes: [] as Note[],
  events: [] as CalendarEvent[],
  aiConversations: [] as any[], // Agent memory/history
  knowledgeBases: [] as KnowledgeBase[],
  knowledgeBaseDocuments: [] as any[],
  settings: {
    theme: 'system',
    aiProvider: 'llamacpp' as AIProvider, // Default to local Ollama
    anthropicApiKey: null,
    openaiApiKey: null,
    apiKey: null,
    autoSave: true,
    autoSaveInterval: 5,
    defaultProjectType: 'general',
    dateFormat: 'MM/dd/yyyy',
    timeFormat: '12h',
    language: 'en',
    backupEnabled: false,
    backupFrequency: 'weekly',
    backupLocation: null,
  } as AppSettings,
};

const savedData = typeof window !== 'undefined' ? localStorage.getItem('gunnars_mock_data') : null;
let parsedData: any = {};
if (savedData) {
  try {
    parsedData = JSON.parse(savedData);
  } catch (e) {
    console.error('[MockElectron] Failed to parse mock data from localStorage:', e);
  }
}

// Deep merge or ensure properties exist
const storage = {
  ...DEFAULT_STORAGE,
  ...parsedData,
  // Ensure nested objects like settings are also merged
  settings: {
    ...DEFAULT_STORAGE.settings,
    ...(parsedData.settings || {}),
  },
  // Ensure arrays exist
  projects: parsedData.projects || DEFAULT_STORAGE.projects,
  tasks: parsedData.tasks || DEFAULT_STORAGE.tasks,
  notes: parsedData.notes || DEFAULT_STORAGE.notes,
  events: parsedData.events || DEFAULT_STORAGE.events,
  aiConversations: parsedData.aiConversations || DEFAULT_STORAGE.aiConversations,
  knowledgeBases: parsedData.knowledgeBases || DEFAULT_STORAGE.knowledgeBases,
  knowledgeBaseDocuments: parsedData.knowledgeBaseDocuments || DEFAULT_STORAGE.knowledgeBaseDocuments,
};

// Helper to persist mock data to localStorage
function persistMockData() {
  if (typeof window !== 'undefined') {
    localStorage.setItem('gunnars_mock_data', JSON.stringify(storage));
  }
}

// Generate UUID
function uuid(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// Server status tracking disabled

// Mock IPC handlers
// eslint-disable-next-line @typescript-eslint/no-explicit-any
// Event listeners storage for mock listen/emit
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const listeners: Record<string, ((event: { payload: any }) => void)[]> = {};

// Mock IPC handlers
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const handlers: Record<string, (input: any) => any> = {
  // Project operations
  'project:list': () => storage.projects,
  'project:get': (id: string) => storage.projects.find((p: Project) => p.id === id) || null,
  'project:create': (data: Partial<Project>) => {
    const project: Project = {
      id: uuid(),
      name: data.name || 'Untitled Project',
      description: data.description || '',
      type: data.type || 'general',
      status: data.status || 'planning',
      lifecycle: (data as any).lifecycle || 'active',
      lifecycleChangedAt: null,
      lifecycleChangedBy: '',
      lifecycleNote: '',
      startDate: data.startDate || null,
      endDate: data.endDate || null,
      budget: data.budget || null,
      color: data.color || '#6366f1',
      icon: data.icon || null,
      metadata: data.metadata || {},
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    storage.projects.push(project);
    persistMockData();
    return project;
  },
  'project:update': ({ id, data }: { id: string; data: Partial<Project> }) => {
    const index = storage.projects.findIndex((p: Project) => p.id === id);
    if (index !== -1) {
      storage.projects[index] = { ...storage.projects[index], ...data, updatedAt: new Date() };
      persistMockData();
      return storage.projects[index];
    }
    return null;
  },
  'project:delete': (id: string) => {
    const index = storage.projects.findIndex((p: Project) => p.id === id);
    if (index !== -1) {
      storage.projects.splice(index, 1);
      persistMockData();
    }
  },
  // Mirrors `project_lifecycle_set` exactly: the three states, an idempotent
  // no-op on the state already held, and the who/when/why stamp. The dev-only
  // browser mock and the Rust command must agree — a mock that disagrees
  // certifies the bug (the `search:global` lesson).
  'project:lifecycle_set': ({
    id,
    lifecycle,
    changedBy,
    note,
  }: {
    id: string;
    lifecycle: string;
    changedBy?: string;
    note?: string;
  }) => {
    const next = String(lifecycle ?? '').trim().toLowerCase();
    if (!['active', 'frozen', 'closed'].includes(next)) {
      throw new Error(
        `'${lifecycle}' is not a project lifecycle state. Valid states: active, frozen, closed.`,
      );
    }
    const index = storage.projects.findIndex((p: Project) => p.id === id);
    if (index === -1) {
      throw new Error('Project not found');
    }
    const current = storage.projects[index] as Project;
    if ((current.lifecycle ?? 'active') === next) return current;
    const now = Date.now();
    storage.projects[index] = {
      ...current,
      lifecycle: next,
      lifecycleChangedAt: now,
      lifecycleChangedBy: changedBy ?? '',
      lifecycleNote: note ?? '',
      updatedAt: new Date(),
    };
    persistMockData();
    return storage.projects[index];
  },

  // Task operations
  'task:list': ({ projectId }: { projectId?: string }) => {
    if (projectId) {
      return storage.tasks.filter((t: Task) => t.projectId === projectId);
    }
    return storage.tasks;
  },
  'task:get': (id: string) => storage.tasks.find((t: Task) => t.id === id) || null,
  'task:create': (data: Partial<Task>) => {
    const task: Task = {
      id: uuid(),
      projectId: data.projectId || '',
      title: data.title || 'Untitled Task',
      description: data.description || '',
      status: data.status || 'todo',
      priority: data.priority || 'medium',
      assignee: data.assignee || null,
      estimatedHours: data.estimatedHours || null,
      actualHours: data.actualHours || null,
      dependencies: data.dependencies || [],
      tags: data.tags || [],
      dueDate: data.dueDate || null,
      startDate: data.startDate || null,
      kanbanColumn: data.kanbanColumn || 'todo',
      sortOrder: 0,
      completedAt: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    storage.tasks.push(task);
    persistMockData();
    return task;
  },
  'task:update': ({ id, data }: { id: string; data: Partial<Task> }) => {
    const index = storage.tasks.findIndex((t: Task) => t.id === id);
    if (index !== -1) {
      storage.tasks[index] = { ...storage.tasks[index], ...data, updatedAt: new Date() };
      persistMockData();
      return storage.tasks[index];
    }
    return null;
  },
  'task:delete': (id: string) => {
    const index = storage.tasks.findIndex((t: Task) => t.id === id);
    if (index !== -1) {
      storage.tasks.splice(index, 1);
      persistMockData();
    }
  },

  // Note operations
  'note:list': ({ projectId }: { projectId?: string }) => {
    if (projectId) {
      return storage.notes.filter((n: Note) => n.projectId === projectId);
    }
    return storage.notes;
  },
  'note:get': (id: string) => storage.notes.find((n: Note) => n.id === id) || null,
  'note:create': (data: Partial<Note>) => {
    const note: Note = {
      id: uuid(),
      projectId: data.projectId || null,
      title: data.title || 'Untitled Note',
      content: data.content || '',
      plainText: data.plainText || '',
      tags: data.tags || [],
      linkedEntities: data.linkedEntities || [],
      isPinned: data.isPinned || false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    storage.notes.push(note);
    persistMockData();
    return note;
  },
  'note:update': ({ id, data }: { id: string; data: Partial<Note> }) => {
    const index = storage.notes.findIndex((n: Note) => n.id === id);
    if (index !== -1) {
      storage.notes[index] = { ...storage.notes[index], ...data, updatedAt: new Date() };
      persistMockData();
      return storage.notes[index];
    }
    return null;
  },
  'note:delete': (id: string) => {
    const index = storage.notes.findIndex((n: Note) => n.id === id);
    if (index !== -1) {
      storage.notes.splice(index, 1);
      persistMockData();
    }
  },
  'note:search': (input: string | { query?: string; projectId?: string }) => {
    // Mirrors `note_search(query, project_id)`: the project filter belongs to
    // the query, exactly as it does in Rust. A string stays supported for any
    // older caller, but the production tool passes the object form.
    const query = typeof input === 'string' ? input : String(input?.query ?? '');
    const projectId = typeof input === 'string' ? undefined : input?.projectId;
    const q = query.toLowerCase();
    return storage.notes.filter(
      (n: Note) =>
        (!projectId || n.projectId === projectId) &&
        (n.title.toLowerCase().includes(q) || n.plainText.toLowerCase().includes(q))
    );
  },

  // Event operations
  'event:list': (input?: { projectId?: string }) => {
    const projectId = input?.projectId;
    if (projectId) {
      return storage.events.filter((e: CalendarEvent) => e.projectId === projectId);
    }
    return storage.events;
  },
  'event:get': (id: string) => storage.events.find((e: CalendarEvent) => e.id === id) || null,
  'event:create': (data: Partial<CalendarEvent>) => {
    // Mirror the native partial UNIQUE index: one verified occurrence per
    // project. The dev mock must not certify a duplicate the app would refuse.
    const occurrenceKey = String(data.outlookOccurrenceKey || '').trim();
    if (
      occurrenceKey &&
      data.projectId &&
      storage.events.some(
        (e: CalendarEvent) =>
          e.projectId === data.projectId && e.outlookOccurrenceKey === occurrenceKey,
      )
    ) {
      throw new Error(
        'UNIQUE constraint failed: events.project_id, events.outlook_occurrence_key',
      );
    }
    const event: CalendarEvent = {
      id: uuid(),
      projectId: data.projectId || null,
      taskId: data.taskId || null,
      title: data.title || 'Untitled Event',
      description: data.description || '',
      type: data.type || 'meeting',
      startDate: data.startDate || Date.now(),
      endDate: data.endDate || Date.now(),
      startTime: data.startTime || 540, // 9:00 AM in minutes since midnight
      endTime: data.endTime || 600, // 10:00 AM in minutes since midnight
      allDay: data.allDay || false,
      recurrence: data.recurrence || null,
      attendees: data.attendees || [],
      location: data.location || null,
      color: data.color || '#3b82f6',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      outlookEntryId: data.outlookEntryId || null,
      outlookOccurrenceKey: data.outlookOccurrenceKey || null,
    };
    storage.events.push(event);
    persistMockData();
    return event;
  },
  'event:update': ({ id, data }: { id: string; data: Partial<CalendarEvent> }) => {
    const index = storage.events.findIndex((e: CalendarEvent) => e.id === id);
    if (index !== -1) {
      storage.events[index] = { ...storage.events[index], ...data, updatedAt: new Date() };
      persistMockData();
      return storage.events[index];
    }
    return null;
  },
  'event:delete': (id: string) => {
    const index = storage.events.findIndex((e: CalendarEvent) => e.id === id);
    if (index !== -1) {
      storage.events.splice(index, 1);
      persistMockData();
    }
  },

  // AI Memory operations
  'ai:getConversation': (id: string) => {
    return storage.aiConversations.find((c: any) => c.conversationId === id || c.id === id) || null;
  },
  'ai:saveConversation': (conversation: any) => {
    const conversationId = conversation.conversationId || conversation.id;
    const index = storage.aiConversations.findIndex((c: any) => c.conversationId === conversationId || c.id === conversationId);

    const updatedConversation = {
      ...conversation,
      id: conversationId,
      conversationId: conversationId,
      updatedAt: new Date()
    };

    if (index !== -1) {
      storage.aiConversations[index] = updatedConversation;
    } else {
      storage.aiConversations.push({ ...updatedConversation, createdAt: new Date() });
    }
    persistMockData();
    return updatedConversation;
  },
  'ai:listConversations': () => storage.aiConversations,
  'ai:clearConversation': (conversationId: string) => {
    const index = storage.aiConversations.findIndex((c: any) => c.conversationId === conversationId || c.id === conversationId);
    if (index !== -1) {
      storage.aiConversations.splice(index, 1);
      persistMockData();
      console.log(`[Mock IPC] Cleared conversation: ${conversationId}`);
    }
    return true;
  },

  // Knowledge Base operations
  'knowledgebase:list': () => storage.knowledgeBases,
  'knowledgebase:create': (data: { name: string; description: string }) => {
    const kb: KnowledgeBase = {
      id: uuid(),
      name: data.name,
      description: data.description || '',
      documentCount: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    storage.knowledgeBases.push(kb);
    persistMockData();
    return kb;
  },
  'knowledgebase:delete': (input: string | { id?: string }) => {
    // Mirrors `knowledgebase_delete` exactly: the command takes `{ id }` and
    // returns a purge report, never a bare boolean.
    const id = typeof input === 'string' ? input : String(input?.id ?? '');
    const existed = storage.knowledgeBases.some((kb: KnowledgeBase) => kb.id === id);
    const documentsRemoved = storage.knowledgeBaseDocuments.filter(
      (doc: any) => doc.knowledgeBaseId === id
    ).length;
    storage.knowledgeBases = storage.knowledgeBases.filter((kb: KnowledgeBase) => kb.id !== id);
    storage.knowledgeBaseDocuments = storage.knowledgeBaseDocuments.filter((doc: any) => doc.knowledgeBaseId !== id);
    persistMockData();
    return {
      removed: existed ? 1 : 0,
      documentsRemoved,
      assetsRemoved: 0,
      embeddingsRemoved: 0,
      cachedTreesRemoved: 0,
      filesRemoved: 0,
      fileCleanupErrors: [],
    };
  },
  'knowledgebase:listDocuments': (kbId: string) => {
    return storage.knowledgeBaseDocuments.filter((doc: any) => doc.knowledgeBaseId === kbId);
  },
  'knowledgebase:addDocument': (data: { knowledgeBaseId: string, name: string, content: string, type: string }) => {
    const newDoc = {
      id: uuid(),
      knowledgeBaseId: data.knowledgeBaseId,
      name: data.name,
      content: data.content,
      type: data.type,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    storage.knowledgeBaseDocuments.push(newDoc);

    // Update document count in the knowledge base
    const kbIndex = storage.knowledgeBases.findIndex((kb: KnowledgeBase) => kb.id === data.knowledgeBaseId);
    if (kbIndex !== -1) {
      storage.knowledgeBases[kbIndex].documentCount++;
      storage.knowledgeBases[kbIndex].updatedAt = new Date();
    }

    persistMockData();
    return newDoc;
  },
  'knowledgebase:deleteDocument': (input: string | { id?: string }) => {
    // Mirrors `knowledgebase_delete_document` exactly: a purge REPORT whose
    // `removed` is the rows-affected count (never a bare number).
    const id = typeof input === 'string' ? input : String(input?.id ?? '');
    const docIndex = storage.knowledgeBaseDocuments.findIndex((doc: any) => doc.id === id);
    let removed = 0;
    if (docIndex !== -1) {
      const kbId = storage.knowledgeBaseDocuments[docIndex].knowledgeBaseId;
      storage.knowledgeBaseDocuments.splice(docIndex, 1);

      // Update document count in the knowledge base
      const kbIndex = storage.knowledgeBases.findIndex((kb: KnowledgeBase) => kb.id === kbId);
      if (kbIndex !== -1 && storage.knowledgeBases[kbIndex].documentCount > 0) {
        storage.knowledgeBases[kbIndex].documentCount--;
        storage.knowledgeBases[kbIndex].updatedAt = new Date();
      }

      persistMockData();
      removed = 1;
    }
    return {
      removed,
      assetsRemoved: 0,
      embeddingsRemoved: 0,
      cachedTreesRemoved: 0,
      filesRemoved: 0,
      fileCleanupErrors: [],
    };
  },
  'knowledgebase:get': (id: string) => {
    console.log('[Mock IPC] knowledgebase:get', id);
    const kb = storage.knowledgeBases.find((kb: KnowledgeBase) => kb.id === id);
    if (!kb) return null;

    // Also include documents
    const documents = storage.knowledgeBaseDocuments.filter((doc: any) => doc.knowledgeBaseId === id);
    return {
      ...kb,
      documents
    };
  },
  // ── 3.79.0 visual evidence: mirrors the Rust commands exactly ────────────
  // The mock has NO managed source bytes, so a resolution is honestly
  // `unavailable` — never a placeholder image — exactly as production behaves
  // when a source's bytes cannot be verified. A fabricated thumbnail here would
  // certify a feature the browser cannot exercise (the `search:global` lesson).
  knowledgebase_document_scope: (arg?: { docId?: string }) => {
    const doc = storage.knowledgeBaseDocuments.find((d: any) => d.id === arg?.docId);
    if (!doc) return { found: false, knowledgeBaseId: '', projectIds: [], name: '' };
    return { found: true, knowledgeBaseId: doc.knowledgeBaseId, projectIds: [], name: doc.name };
  },
  knowledgebase_resolve_visual_source: (arg?: { sourceId?: string; projectId?: string }) => {
    console.log('[Mock IPC] knowledgebase_resolve_visual_source', arg);
    return {
      status: 'unavailable',
      code: 'missing_file',
      reason: 'Mock browser mode has no managed source bytes. Run the desktop app to resolve visual evidence.',
    };
  },
  'knowledgebase:uploadFile': (data: { knowledgeBaseId: string, filePath: string, name: string, type: string }) => {
    const isPdf = data.name.toLowerCase().endsWith('.pdf');
    const newDoc = {
      id: uuid(),
      knowledgeBaseId: data.knowledgeBaseId,
      name: data.name,
      type: data.type,
      content: isPdf
        ? `[PDF Content for ${data.name}]: This is a PDF document. In mock mode, the text extraction is simulated. Please refer to the document by its name: ${data.name}.`
        : `[Document Content for ${data.name}]: This is a ${data.type} file. In mock mode, we simulate the content based on the filename.`,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    storage.knowledgeBaseDocuments.push(newDoc);

    // Update document count in the knowledge base
    const kbIndex = storage.knowledgeBases.findIndex((kb: KnowledgeBase) => kb.id === data.knowledgeBaseId);
    if (kbIndex !== -1) {
      storage.knowledgeBases[kbIndex].documentCount++;
      storage.knowledgeBases[kbIndex].updatedAt = new Date();
    }

    persistMockData();
    return newDoc;
  },
  'knowledgebase:generateDocument': async ({ title, content, format }: { title: string, content: string, format: string }) => {
    console.log(`[Mock] Generating ${format} document: ${title} (${content.length} chars)`);

    // Use the real browser document generator
    const result = await generateDocumentInBrowser(
      title,
      content,
      format as 'pdf' | 'docx' | 'xlsx'
    );

    if (result.success) {
      return { success: true, path: result.filename };
    } else {
      throw new Error(result.error || 'Document generation failed');
    }
  },

  'knowledgebase:query': async ({ knowledgeBaseId, query }: { knowledgeBaseId?: string; query: string }) => {
    console.log('[Mock IPC] knowledgebase:query', { knowledgeBaseId, query });

    let sources = storage.knowledgeBaseDocuments;
    if (knowledgeBaseId) {
      sources = sources.filter((d: any) => d.knowledgeBaseId === knowledgeBaseId);
    }

    if (sources.length === 0) {
      return {
        answer: "This knowledge base is currently empty. Please upload some documents first.",
        sources: [],
      };
    }

    // For Ollama, we simulate the analysis or return a placeholder
    // In the real implementation, this would call the agentController
    return {
      answer: `[Mock Analysis] Processed ${sources.length} documents. In the real app, Ollama (via AgentController) will analyze: ${sources.map((d: any) => d.name).join(', ')}`,
      sources: sources.slice(0, 5).map((d: any) => d.name),
    };
  },
  'knowledgebase:upload-document': (data: { knowledgeBaseId: string; name: string; content: string; type: string; size: number }) => {
    const kbIndex = storage.knowledgeBases.findIndex((kb: KnowledgeBase) => kb.id === data.knowledgeBaseId);
    if (kbIndex === -1) throw new Error('Knowledge base not found');

    const doc = {
      id: uuid(),
      ...data,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    storage.knowledgeBaseDocuments.push(doc);

    // Update document count in the knowledge base
    storage.knowledgeBases[kbIndex].documentCount++;
    storage.knowledgeBases[kbIndex].updatedAt = new Date();

    persistMockData();
    return doc;
  },
  'dialog:openFile': (options: any) => {
    console.log('[Mock IPC] dialog:openFile', options);
    // In browser mode, we can't open a native file dialog.
    alert('Native file dialog is not available in browser mode. Please use the "Add" button to upload files from your computer.');
    return { canceled: true, filePaths: [] };
  },
  'dialog:parseAndUploadFile': async (data: { knowledgeBaseId: string, filePath: string }) => {
    console.log('[Mock IPC] dialog:parseAndUploadFile', data);
    // Simulate parsing and uploading
    const fileName = data.filePath.split(/[\\/]/).pop() || 'mock-document.pdf';
    const newDoc = {
      id: uuid(),
      knowledgeBaseId: data.knowledgeBaseId,
      name: fileName,
      content: `[Mock Content] This is simulated content for file: ${fileName}. Native file parsing is not available in browser mode.`,
      type: fileName.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'text/plain',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    storage.knowledgeBaseDocuments.push(newDoc);

    // Update document count in the knowledge base
    const kbIndex = storage.knowledgeBases.findIndex((kb: KnowledgeBase) => kb.id === data.knowledgeBaseId);
    if (kbIndex !== -1) {
      storage.knowledgeBases[kbIndex].documentCount++;
      storage.knowledgeBases[kbIndex].updatedAt = new Date();
    }

    persistMockData();
    return newDoc;
  },

  // Settings
  'settings:get': () => storage.settings,
  'settings:update': (data: Partial<AppSettings>) => {
    storage.settings = { ...storage.settings, ...data };
    persistMockData();
    return storage.settings;
  },

  // Export
  'export:backup': () => {
    const data = JSON.stringify(storage, null, 2);
    return { success: true, path: 'gunnars-mock-backup.json', data };
  },
  'project:summarize': (projectId: string) => {
    const project = storage.projects.find((p: Project) => p.id === projectId);
    if (!project) return null;
    const tasks = storage.tasks.filter((t: Task) => t.projectId === projectId);
    const notes = storage.notes.filter((n: Note) => n.projectId === projectId);
    const events = storage.events.filter((e: CalendarEvent) => e.projectId === projectId);
    return {
      project,
      taskCount: tasks.length,
      noteCount: notes.length,
      eventCount: events.length,
      tasks: tasks.slice(0, 5)
    };
  },
  'ai:getProjectContext': (projectId: string) => {
    const project = storage.projects.find((p: Project) => p.id === projectId);
    if (!project) return null;
    const tasks = storage.tasks.filter((t: Task) => t.projectId === projectId);
    const notes = storage.notes.filter((n: Note) => n.projectId === projectId);
    const events = storage.events.filter((e: CalendarEvent) => e.projectId === projectId);
    const knowledgeBases = storage.knowledgeBases; // In mock, all KBs are available

    return {
      project,
      tasks,
      notes,
      events,
      knowledgeBases,
      taskSummary: {
        total: tasks.length,
        done: tasks.filter((t: Task) => isCompletedTask(t)).length,
        inProgress: tasks.filter((t: Task) => t.status === 'in-progress').length,
        todo: tasks.filter((t: Task) => t.status === 'todo').length,
      }
    };
  },
  'project:export-doc': ({ projectId, format }: { projectId: string; format: string }) => {
    const project = storage.projects.find((p: Project) => p.id === projectId);
    return { success: true, path: `${project?.name || 'project'}-report.${format}` };
  },
  'project:linkKnowledgeBase': ({ projectId, knowledgeBaseId }: { projectId: string; knowledgeBaseId: string }) => {
    console.log(`[Mock] Linked KB ${knowledgeBaseId} to project ${projectId}`);
    return true;
  },
  'project:unlinkKnowledgeBase': ({ projectId, knowledgeBaseId }: { projectId: string; knowledgeBaseId: string }) => {
    console.log(`[Mock] Unlinked KB ${knowledgeBaseId} from project ${projectId}`);
    return true;
  },
  // Rust `search_global` (commands/settings.rs) keys every row `name` — for
  // projects, tasks, notes AND events alike — and returns no `projectId`. This
  // mock used to key them `title` and add a `projectId`, and the `global_search`
  // tool handler was written against THIS shape: it read `r.title`, worked
  // perfectly in the browser, and rendered "- [task] undefined" for every result
  // in the real app. A mock that disagrees with its command is worse than no
  // mock, because it certifies the bug. Keep this identical to the Rust shape.
  'search:global': (query: string) => {
    const results: any[] = [];
    const q = query.toLowerCase();
    storage.projects.forEach((p: Project) => { if (p.name.toLowerCase().includes(q)) results.push({ type: 'project', name: p.name, id: p.id }); });
    storage.tasks.forEach((t: Task) => { if (t.title.toLowerCase().includes(q)) results.push({ type: 'task', name: t.title, id: t.id }); });
    storage.notes.forEach((n: Note) => { if (n.title.toLowerCase().includes(q)) results.push({ type: 'note', name: n.title, id: n.id }); });
    storage.events.forEach((e: CalendarEvent) => { if (e.title.toLowerCase().includes(q)) results.push({ type: 'event', name: e.title, id: e.id }); });
    return results;
  },
  'web:search': (query: string) => {
    return `[Mock Web Search] Results for "${query}":\n1. Result one from mock search\n2. Result two from mock search`;
  },
  'file:analyze': (path: string) => {
    return `[Mock File Analysis] Analyzed file at ${path}. Content appears to be a document related to project management.`;
  },

  // AI & Ollama
  'ai:chat': async (data: { message: string; systemPrompt?: string }) => {
    console.log('[Mock AI] Received chat request:', data);

    return {
      response: `[Mock AI Response] You said: "${data.message}". (Running in browser mode — use Tauri app for real AI)`,
      model: 'mock-gpt',
      fromCache: false
    };
  },
  'ai:ollama_request': async (data: { method: string; endpoint: string; body: any }) => {
    console.log('[Mock IPC] ai:ollama_request', data.endpoint);
    const OLLAMA_BASE_URL = 'http://127.0.0.1:11434';

    try {
      const response = await fetch(`${OLLAMA_BASE_URL}${data.endpoint}`, {
        method: data.method,
        headers: { 'Content-Type': 'application/json' },
        body: data.method !== 'GET' ? JSON.stringify(data.body) : undefined,
      });

      if (!response.ok) {
        const errorText = await response.text();
        console.error('[Mock IPC] Ollama error:', response.status, errorText);
        return { error: `Ollama request failed: ${response.status} - ${errorText}` };
      }

      const result = await response.json();
      console.log('[Mock IPC] Ollama response received for', data.endpoint);
      return result;
    } catch (error: any) {
      console.error('[Mock IPC] Ollama connection error:', error.message);
      return { error: `Cannot connect to Ollama: ${error.message}` };
    }
  },
  'ai:generateImage': async (data: { prompt: string; aspectRatio?: string; style?: string }) => {
    console.log('[Mock AI] Received image generation request:', data);
    return { success: false, error: 'Image generation has been removed from this application' };
  },

};

// Mock invoke function
export function mockInvoke(channel: string, input?: unknown): Promise<unknown> {
  console.log(`[Mock IPC] ${channel}`, input);
  const handler = handlers[channel];
  if (handler) {
    try {
      const result = handler(input);
      return Promise.resolve(result);
    } catch (error) {
      return Promise.reject(error);
    }
  }
  console.warn(`[Mock IPC] No handler for channel: ${channel}`);
  return Promise.resolve(null);
}

// Initialize mock electron on window if not in Electron or if preload failed
export function initMockElectron() {
  if (typeof window !== 'undefined') {
    // Check if we are in Electron or Tauri
    const userAgent = window.navigator.userAgent.toLowerCase();
    const isElectron = userAgent.includes('electron');
    const hasElectronBridge = !!(window as any).electron;

    console.log('[MockElectron] init check:', { isElectron, hasElectronBridge, userAgent });

    if (!hasElectronBridge) {
      if (isElectron) {
        console.warn('[MockElectron] Running in Electron but bridge is MISSING! Initializing mock as fallback.');
      } else {
        console.log('[MockElectron] Initializing Mock Electron (Browser mode)');
      }
      (window as any).electron = {
        invoke: mockInvoke,
        on: (channel: string, _cb: any) => console.log(`[Mock IPC] Subscribe to ${channel}`),
        off: (channel: string, _cb: any) => console.log(`[Mock IPC] Unsubscribe from ${channel}`),
        listen: (channel: string, callback: (event: { payload: any }) => void) => {
          console.log(`[Mock IPC] Listen to ${channel}`);
          // Store callback for later triggering
          if (!listeners[channel]) {
            listeners[channel] = [];
          }
          listeners[channel].push(callback);
          // Return unsubscribe function
          return Promise.resolve(() => {
            const index = listeners[channel].indexOf(callback);
            if (index > -1) {
              listeners[channel].splice(index, 1);
            }
          });
        },
        emit: (channel: string, payload: any) => {
          console.log(`[Mock IPC] Emit ${channel}`, payload);
          if (listeners[channel]) {
            listeners[channel].forEach(cb => cb({ payload }));
          }
        },
      };
    } else {
      console.log('[MockElectron] Existing bridge detected, skipping mock initialization.');
    }
  }
}



