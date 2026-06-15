/**
 * AI Tool definitions for Gemini/Ollama function calling
 * These tools allow the AI to perform actions in the project management system
 *
 * IMPORTANT: All tools are AI-accessible for comprehensive project management
 */

export const aiTools = [
  // ============ PROJECT MANAGEMENT TOOLS ============
  {
    name: 'create_project',
    description: 'Create a new project in the system',
    parameters: {
      type: 'OBJECT',
      properties: {
        name: {
          type: 'STRING',
          description: 'The name of the project',
        },
        description: {
          type: 'STRING',
          description: 'A brief description of the project',
        },
        type: {
          type: 'STRING',
          description: 'Project type',
          enum: ['software', 'research', 'design', 'construction', 'general'],
        },
        status: {
          type: 'STRING',
          description: 'Current status of the project',
          enum: ['planning', 'active', 'on_hold', 'completed', 'archived'],
        },
        budget: {
          type: 'NUMBER',
          description: 'Project budget (optional)',
        },
      },
      required: ['name'],
    },
  },
  {
    name: 'undo_operation',
    description:
      'Undo a specific AI operation by its ID. Use this when the user wants to undo a specific action they can identify from the what_did_i_do results.',
    parameters: {
      type: 'OBJECT',
      properties: {
        operationId: {
          type: 'NUMBER',
          description: 'The ID of the operation to undo (from what_did_i_do results)',
        },
      },
      required: ['operationId'],
    },
  },
  {
    name: 'resolve_entity',
    description:
      'Resolve an ambiguous entity reference to a concrete ID. Use this when the user references a task/project/note by name and you need the exact ID. Returns confidence level — if low, ask the user to clarify.',
    parameters: {
      type: 'OBJECT',
      properties: {
        reference: {
          type: 'STRING',
          description:
            'The name or reference to resolve (e.g., "M-Hús" or "the task I just created")',
        },
        entityType: {
          type: 'STRING',
          enum: [
            'project',
            'task',
            'note',
            'event',
            'rfi',
            'time_entry',
            'notebook',
            'deliverable',
            'finance_row',
          ],
          description: 'The type of entity to resolve',
        },
        projectId: {
          type: 'STRING',
          description: 'Optional project to search within',
        },
      },
      required: ['reference', 'entityType'],
    },
  },
  {
    name: 'get_project',
    description:
      'Get detailed information about a specific project including tasks, notes, and events count',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: {
          type: 'STRING',
          description: 'The ID of the project to retrieve',
        },
      },
      required: ['id'],
    },
  },
  {
    name: 'update_project',
    description: 'Update an existing project details, status, or budget',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: {
          type: 'STRING',
          description: 'The ID of the project to update',
        },
        name: { type: 'STRING', description: 'New project name' },
        description: { type: 'STRING', description: 'New project description' },
        type: {
          type: 'STRING',
          enum: ['software', 'research', 'design', 'construction', 'general'],
        },
        status: {
          type: 'STRING',
          enum: ['planning', 'active', 'on_hold', 'completed', 'archived'],
        },
        budget: { type: 'NUMBER', description: 'New budget amount' },
        color: { type: 'STRING', description: 'Hex color code for the project' },
      },
      required: ['id'],
    },
  },
  {
    name: 'delete_project',
    description:
      'Delete an existing project and all its associated tasks and notes. REQUIRES USER CONFIRMATION.',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: {
          type: 'STRING',
          description: 'The ID of the project to delete',
        },
        name: {
          type: 'STRING',
          description: 'The name of the project (for confirmation display)',
        },
      },
      required: ['id'],
    },
  },
  {
    name: 'summarize_project',
    description:
      'Generate a comprehensive summary of a project, including tasks, notes, and progress',
    parameters: {
      type: 'OBJECT',
      properties: {
        projectId: {
          type: 'STRING',
          description: 'The ID of the project to summarize',
        },
      },
      required: ['projectId'],
    },
  },
  {
    name: 'export_project_document',
    description: 'Generate and export a project report as a Word or PDF document',
    parameters: {
      type: 'OBJECT',
      properties: {
        projectId: {
          type: 'STRING',
          description: 'The ID of the project to export',
        },
        format: {
          type: 'STRING',
          description: 'The output format',
          enum: ['docx', 'pdf'],
        },
        template: {
          type: 'STRING',
          description: 'Optional template name',
          enum: ['summary', 'detailed', 'milestones'],
        },
      },
      required: ['projectId', 'format'],
    },
  },

  {
    name: 'analyze_and_create_tasks',
    description:
      'Analyze a project and automatically create new tasks based on its current state, notes, and goals. Use this to break down projects or suggest next steps.',
    parameters: {
      type: 'OBJECT',
      properties: {
        projectId: {
          type: 'STRING',
          description: 'The ID of the project to analyze',
        },
        criteria: {
          type: 'STRING',
          description:
            'Specific focus for the analysis (e.g., "missing milestones", "technical debt", "marketing steps")',
        },
        maxTasks: {
          type: 'NUMBER',
          description: 'Maximum number of tasks to create (default: 5)',
        },
      },
      required: ['projectId'],
    },
  },

  // ============ TASK MANAGEMENT TOOLS ============
  {
    name: 'create_task',
    description: 'Create a new task within a project',
    parameters: {
      type: 'OBJECT',
      properties: {
        projectId: {
          type: 'STRING',
          description: 'The ID of the project to add the task to',
        },
        title: {
          type: 'STRING',
          description: 'The title of the task',
        },
        description: {
          type: 'STRING',
          description: 'Detailed description of the task',
        },
        priority: {
          type: 'STRING',
          description: 'Task priority',
          enum: ['low', 'medium', 'high', 'urgent', 'critical'],
        },
        status: {
          type: 'STRING',
          description: 'Initial status of the task',
          enum: ['todo', 'in-progress', 'review', 'blocked', 'done'],
        },
        estimatedHours: {
          type: 'NUMBER',
          description: 'Estimated time to complete in hours',
        },
        dueDate: {
          type: 'STRING',
          description: 'Due date in ISO format (YYYY-MM-DD)',
        },
      },
      required: ['title'],
    },
  },
  {
    name: 'list_tasks',
    description: 'Get a list of tasks, optionally filtered by project or status',
    parameters: {
      type: 'OBJECT',
      properties: {
        projectId: {
          type: 'STRING',
          description: 'Optional project ID to filter tasks',
        },
        status: {
          type: 'STRING',
          description: 'Optional status filter',
          enum: ['todo', 'in-progress', 'review', 'blocked', 'done'],
        },
      },
    },
  },
  {
    name: 'update_task',
    description:
      'Update an existing task status, priority, or details. Use this to mark tasks complete, change priority, update description, etc.',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: {
          type: 'STRING',
          description: 'The ID of the task to update',
        },
        title: { type: 'STRING', description: 'New task title' },
        description: { type: 'STRING', description: 'New task description' },
        status: { type: 'STRING', enum: ['todo', 'in-progress', 'review', 'blocked', 'done'] },
        priority: { type: 'STRING', enum: ['low', 'medium', 'high', 'urgent', 'critical'] },
        dueDate: { type: 'STRING', description: 'Due date in ISO format (YYYY-MM-DD)' },
        estimatedHours: { type: 'NUMBER', description: 'Estimated hours' },
        actualHours: { type: 'NUMBER', description: 'Actual hours spent' },
      },
      required: ['id'],
    },
  },
  {
    name: 'delete_task',
    description: 'Delete a specific task. REQUIRES USER CONFIRMATION.',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: {
          type: 'STRING',
          description: 'The ID of the task to delete',
        },
        title: {
          type: 'STRING',
          description: 'The title of the task (for confirmation display)',
        },
      },
      required: ['id'],
    },
  },

  // ============ NOTE MANAGEMENT TOOLS ============
  {
    name: 'create_note',
    description: 'Create a new note or document, optionally linked to a project',
    parameters: {
      type: 'OBJECT',
      properties: {
        title: {
          type: 'STRING',
          description: 'Title of the note',
        },
        content: {
          type: 'STRING',
          description: 'Content of the note in markdown or plain text',
        },
        projectId: {
          type: 'STRING',
          description: 'Optional project ID to associate the note with',
        },
        tags: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description: 'Optional tags for categorization',
        },
      },
      required: ['title', 'content'],
    },
  },
  {
    name: 'list_notes',
    description: 'Get a list of all notes, optionally filtered by project',
    parameters: {
      type: 'OBJECT',
      properties: {
        projectId: {
          type: 'STRING',
          description: 'Optional project ID to filter notes',
        },
      },
    },
  },
  {
    name: 'search_knowledge_base',
    description:
      'Search for information within uploaded documents and libraries (Knowledge Base). Returns relevant content from documents.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description: 'The search term or phrase',
        },
        knowledgeBaseId: {
          type: 'STRING',
          description: 'Optional ID of a specific library to search within',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_knowledge_base',
    description:
      'Get details about a specific knowledge base including its document count and description.',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: {
          type: 'STRING',
          description: 'The ID of the knowledge base to retrieve',
        },
      },
      required: ['id'],
    },
  },
  {
    name: 'link_knowledge_base_to_project',
    description:
      'Link a knowledge base to a project so its documents become part of the project context for AI',
    parameters: {
      type: 'OBJECT',
      properties: {
        projectId: {
          type: 'STRING',
          description: 'The project ID',
        },
        knowledgeBaseId: {
          type: 'STRING',
          description: 'The knowledge base ID to link',
        },
      },
      required: ['projectId', 'knowledgeBaseId'],
    },
  },
  {
    name: 'unlink_knowledge_base_from_project',
    description:
      'Unlink a knowledge base from a project. The knowledge base will no longer be part of the project context.',
    parameters: {
      type: 'OBJECT',
      properties: {
        projectId: {
          type: 'STRING',
          description: 'The project ID',
        },
        knowledgeBaseId: {
          type: 'STRING',
          description: 'The knowledge base ID to unlink',
        },
      },
      required: ['projectId', 'knowledgeBaseId'],
    },
  },
  {
    name: 'create_notebook',
    description: 'Create a new notebook (knowledge base) for storing and analyzing documents.',
    parameters: {
      type: 'OBJECT',
      properties: {
        name: {
          type: 'STRING',
          description: 'Name for the notebook',
        },
        description: {
          type: 'STRING',
          description: 'Optional description of the notebook',
        },
        projectId: {
          type: 'STRING',
          description: 'Optional project ID to automatically link the notebook to',
        },
      },
      required: ['name'],
    },
  },
  {
    name: 'rename_notebook',
    description: 'Rename an existing notebook (knowledge base).',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: {
          type: 'STRING',
          description: 'The ID of the notebook to rename',
        },
        name: {
          type: 'STRING',
          description: 'The new name for the notebook',
        },
        description: {
          type: 'STRING',
          description: 'Optional updated description',
        },
      },
      required: ['id', 'name'],
    },
  },
  {
    name: 'delete_notebook',
    description:
      'Delete a notebook (knowledge base) and all its documents. REQUIRES USER CONFIRMATION.',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: {
          type: 'STRING',
          description: 'The ID of the notebook to delete',
        },
        name: {
          type: 'STRING',
          description: 'The name of the notebook (for confirmation display)',
        },
      },
      required: ['id'],
    },
  },
  {
    name: 'list_notebook_documents',
    description: 'List all documents in a notebook (knowledge base).',
    parameters: {
      type: 'OBJECT',
      properties: {
        knowledgeBaseId: {
          type: 'STRING',
          description: 'The ID of the notebook to list documents from',
        },
      },
      required: ['knowledgeBaseId'],
    },
  },
  {
    name: 'delete_note',
    description: 'Delete a specific note. REQUIRES USER CONFIRMATION.',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: {
          type: 'STRING',
          description: 'The ID of the note to delete',
        },
        title: {
          type: 'STRING',
          description: 'The title of the note (for confirmation display)',
        },
      },
      required: ['id'],
    },
  },
  {
    name: 'update_note',
    description: "Update an existing note's title, content, or tags.",
    parameters: {
      type: 'OBJECT',
      properties: {
        id: {
          type: 'STRING',
          description: 'The ID of the note to update',
        },
        title: {
          type: 'STRING',
          description: 'New title for the note',
        },
        content: {
          type: 'STRING',
          description: 'New content for the note in markdown or plain text',
        },
        tags: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description: 'Updated tags for the note',
        },
      },
      required: ['id'],
    },
  },

  // ============ EVENT/CALENDAR TOOLS ============
  {
    name: 'create_event',
    description: 'Schedule a new event, meeting, or deadline in the calendar',
    parameters: {
      type: 'OBJECT',
      properties: {
        title: {
          type: 'STRING',
          description: 'Title of the event',
        },
        description: {
          type: 'STRING',
          description: 'Description of the event',
        },
        type: {
          type: 'STRING',
          description: 'Type of event',
          enum: ['meeting', 'deadline', 'milestone', 'reminder', 'other'],
        },
        startDate: {
          type: 'STRING',
          description: 'Start date (ISO format YYYY-MM-DD, or "today", "tomorrow")',
        },
        startTime: {
          type: 'STRING',
          description: 'Start time (24h format HH:mm)',
        },
        endDate: {
          type: 'STRING',
          description: 'End date (ISO format YYYY-MM-DD)',
        },
        endTime: {
          type: 'STRING',
          description: 'End time (24h format HH:mm)',
        },
        location: {
          type: 'STRING',
          description: 'Location of the event',
        },
        projectId: {
          type: 'STRING',
          description: 'Optional project ID to link the event to',
        },
      },
      required: ['title', 'startDate', 'startTime'],
    },
  },
  {
    name: 'list_events',
    description: 'Get a list of upcoming events from the calendar',
    parameters: {
      type: 'OBJECT',
      properties: {
        projectId: {
          type: 'STRING',
          description: 'Optional project ID to filter events',
        },
        startDate: {
          type: 'STRING',
          description: 'Optional start date to filter events from',
        },
      },
    },
  },
  {
    name: 'update_event',
    description: 'Update an existing calendar event',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: {
          type: 'STRING',
          description: 'The ID of the event to update',
        },
        title: { type: 'STRING' },
        description: { type: 'STRING' },
        type: { type: 'STRING', enum: ['meeting', 'deadline', 'milestone', 'reminder', 'other'] },
        startDate: { type: 'STRING' },
        startTime: { type: 'STRING' },
        location: { type: 'STRING' },
        projectId: { type: 'STRING', description: 'Link to project' },
      },
      required: ['id'],
    },
  },
  {
    name: 'delete_event',
    description: 'Delete a specific calendar event. REQUIRES USER CONFIRMATION.',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: {
          type: 'STRING',
          description: 'The ID of the event to delete',
        },
        title: {
          type: 'STRING',
          description: 'The title of the event (for confirmation display)',
        },
      },
      required: ['id'],
    },
  },

  // ============ KNOWLEDGE BASE TOOLS ============
  {
    name: 'list_knowledge_bases',
    description:
      'Get a list of all document libraries (Knowledge Bases) with their document counts',
    parameters: {
      type: 'OBJECT',
      properties: {},
    },
  },
  {
    name: 'search_knowledge_base',
    description:
      'Search for information within uploaded documents and libraries (Knowledge Base). Returns relevant content from documents.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description: 'The search term or phrase',
        },
        knowledgeBaseId: {
          type: 'STRING',
          description: 'Optional ID of a specific library to search within',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'link_knowledge_base_to_project',
    description:
      'Link a knowledge base to a project so its documents become part of the project context for AI',
    parameters: {
      type: 'OBJECT',
      properties: {
        projectId: {
          type: 'STRING',
          description: 'The project ID',
        },
        knowledgeBaseId: {
          type: 'STRING',
          description: 'The knowledge base ID to link',
        },
      },
      required: ['projectId', 'knowledgeBaseId'],
    },
  },

  // ============ RFI (REQUEST FOR INFORMATION) TOOLS ============
  {
    name: 'list_rfi',
    description:
      'List all RFIs (Requests for Information) for a project, optionally filtered by status.',
    parameters: {
      type: 'OBJECT',
      properties: {
        projectId: {
          type: 'STRING',
          description: 'The project ID to list RFIs for',
        },
        status: {
          type: 'STRING',
          enum: ['draft', 'submitted', 'under-review', 'answered', 'closed', 'void'],
          description: 'Optional status filter',
        },
      },
      required: ['projectId'],
    },
  },
  {
    name: 'create_rfi',
    description: 'Create a new RFI (Request for Information) for a project.',
    parameters: {
      type: 'OBJECT',
      properties: {
        projectId: {
          type: 'STRING',
          description: 'The project ID',
        },
        subject: {
          type: 'STRING',
          description: 'Subject/title of the RFI',
        },
        description: {
          type: 'STRING',
          description: 'Detailed description of the information request',
        },
        category: {
          type: 'STRING',
          enum: ['design', 'specification', 'site-condition', 'coordination', 'other'],
          description: 'Category of the RFI',
        },
        priority: {
          type: 'STRING',
          enum: ['low', 'medium', 'high', 'critical'],
          description: 'Priority level',
        },
        dueDate: {
          type: 'STRING',
          description: 'Due date for the RFI response (ISO format YYYY-MM-DD)',
        },
        assignedTo: {
          type: 'STRING',
          description: 'Person responsible for answering',
        },
      },
      required: ['projectId', 'subject', 'description'],
    },
  },
  {
    name: 'update_rfi',
    description: 'Update an existing RFI — change status, add a response, or modify details.',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: {
          type: 'STRING',
          description: 'The ID of the RFI to update',
        },
        status: {
          type: 'STRING',
          enum: ['draft', 'submitted', 'under-review', 'answered', 'closed', 'void'],
          description: 'New status',
        },
        response: {
          type: 'STRING',
          description: 'Response/answer to the RFI',
        },
        priority: {
          type: 'STRING',
          enum: ['low', 'medium', 'high', 'critical'],
          description: 'Updated priority',
        },
        assignedTo: {
          type: 'STRING',
          description: 'Updated assignee',
        },
        notes: {
          type: 'STRING',
          description: 'Additional notes',
        },
      },
      required: ['id'],
    },
  },
  {
    name: 'delete_rfi',
    description: 'Delete an RFI. REQUIRES USER CONFIRMATION.',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: {
          type: 'STRING',
          description: 'The ID of the RFI to delete',
        },
      },
      required: ['id'],
    },
  },

  // ============ TIME ENTRY TOOLS ============
  {
    name: 'list_time_entries',
    description: 'List time entries for a project, optionally filtered by date range.',
    parameters: {
      type: 'OBJECT',
      properties: {
        projectId: {
          type: 'STRING',
          description: 'The project ID to list time entries for',
        },
        taskId: {
          type: 'STRING',
          description: 'Optional task ID to filter by',
        },
      },
      required: ['projectId'],
    },
  },
  {
    name: 'create_time_entry',
    description: 'Log a time entry for work done on a project.',
    parameters: {
      type: 'OBJECT',
      properties: {
        projectId: {
          type: 'STRING',
          description: 'The project ID',
        },
        taskId: {
          type: 'STRING',
          description: 'Optional task ID to associate the time with',
        },
        description: {
          type: 'STRING',
          description: 'Description of the work done',
        },
        hours: {
          type: 'NUMBER',
          description: 'Number of hours worked',
        },
        date: {
          type: 'STRING',
          description: 'Date of the work (ISO format YYYY-MM-DD, or "today", "yesterday")',
        },
        billable: {
          type: 'BOOLEAN',
          description: 'Whether this time is billable (default: true)',
        },
      },
      required: ['projectId', 'description', 'hours', 'date'],
    },
  },
  {
    name: 'update_time_entry',
    description: 'Update an existing time entry.',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: {
          type: 'STRING',
          description: 'The ID of the time entry to update',
        },
        description: {
          type: 'STRING',
          description: 'Updated description',
        },
        hours: {
          type: 'NUMBER',
          description: 'Updated hours',
        },
        billable: {
          type: 'BOOLEAN',
          description: 'Updated billable status',
        },
      },
      required: ['id'],
    },
  },
  {
    name: 'delete_time_entry',
    description: 'Delete a time entry. REQUIRES USER CONFIRMATION.',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: {
          type: 'STRING',
          description: 'The ID of the time entry to delete',
        },
      },
      required: ['id'],
    },
  },

  // ============= SEARCH & ANALYSIS TOOLS ============
  {
    name: 'global_search',
    description:
      'Search across everything: projects, tasks, events, and notes. Use this for broad queries.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: { type: 'STRING', description: 'The search term' },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_dashboard_insights',
    description:
      'Get AI-driven proactive insights about the entire workspace. Analyzes overdue tasks, upcoming events, and project progress to provide recommendations.',
    parameters: {
      type: 'OBJECT',
      properties: {
        focus: {
          type: 'STRING',
          description:
            'Optional focus area for the insights (e.g., "productivity", "deadlines", "budget")',
          enum: ['productivity', 'deadlines', 'budget', 'overview'],
        },
      },
    },
  },

  // ============ FILE & WEB TOOLS ============
  {
    name: 'analyze_file',
    description: 'Read and analyze the content of a local file to extract information',
    parameters: {
      type: 'OBJECT',
      properties: {
        path: {
          type: 'STRING',
          description: 'The absolute path to the file to analyze',
        },
      },
      required: ['path'],
    },
  },
  {
    name: 'generate_document',
    description:
      'Generate a PDF, Word, or Excel document based on provided content. Use this when the user asks for a report, export, or PDF of analysis results.',
    parameters: {
      type: 'OBJECT',
      properties: {
        title: { type: 'STRING', description: 'Title of the document' },
        content: {
          type: 'STRING',
          description: 'The markdown or text content to include in the document',
        },
        format: {
          type: 'STRING',
          enum: ['pdf', 'docx', 'xlsx'],
          description: 'Desired file format',
        },
        filename: { type: 'STRING', description: 'Optional custom filename' },
      },
      required: ['title', 'content', 'format'],
    },
  },
  {
    name: 'web_search',
    description: 'Search the web for information relevant to the project or task',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description: 'The search query',
        },
      },
      required: ['query'],
    },
  },

  // ============ CONTEXT TOOLS ============
  {
    name: 'get_project_context',
    description:
      'Get full context for a project including all tasks, notes, events, finance rows, deliverables, and linked knowledge bases. Use this to understand a project comprehensively before taking actions.',
    parameters: {
      type: 'OBJECT',
      properties: {
        projectId: {
          type: 'STRING',
          description: 'The project ID to get full context for',
        },
      },
      required: ['projectId'],
    },
  },
  {
    name: 'list_finance_rows',
    description:
      'List all finance rows (budget items) for a project. Returns budget hours, actual hours, progress, CPI, and EAC calculations.',
    parameters: {
      type: 'OBJECT',
      properties: {
        projectId: {
          type: 'STRING',
          description: 'The project ID to get finance rows for',
        },
      },
      required: ['projectId'],
    },
  },
  {
    name: 'get_finance_summary',
    description:
      'Get aggregate financial summary for a project including total budget, actual hours, and health indicators.',
    parameters: {
      type: 'OBJECT',
      properties: {
        projectId: {
          type: 'STRING',
          description: 'The project ID to get finance summary for',
        },
      },
      required: ['projectId'],
    },
  },
  {
    name: 'list_deliverables',
    description:
      'List all deliverables (afurðir) for a project including status, priority, planned hours, and linked finance rows.',
    parameters: {
      type: 'OBJECT',
      properties: {
        projectId: {
          type: 'STRING',
          description: 'The project ID to get deliverables for',
        },
      },
      required: ['projectId'],
    },
  },
  {
    name: 'get_deliverable_summary',
    description:
      'Get aggregate deliverables summary for a project including counts by status and overdue items.',
    parameters: {
      type: 'OBJECT',
      properties: {
        projectId: {
          type: 'STRING',
          description: 'The project ID to get deliverables summary for',
        },
      },
      required: ['projectId'],
    },
  },
  {
    name: 'create_finance_row',
    description: 'Create a new finance row (budget item) for a project.',
    parameters: {
      type: 'OBJECT',
      properties: {
        projectId: { type: 'STRING', description: 'The project ID' },
        name: { type: 'STRING', description: 'Name of the finance row' },
        code: { type: 'STRING', description: 'Optional code/reference' },
        division: { type: 'STRING', description: 'Division or work package' },
        budgetHours: { type: 'NUMBER', description: 'Budgeted hours (BAC)' },
        actualHours: { type: 'NUMBER', description: 'Actual hours spent (AC)' },
        progressPercent: { type: 'NUMBER', description: 'Progress percentage (0-100)' },
      },
      required: ['projectId', 'name'],
    },
  },
  {
    name: 'update_finance_row',
    description: 'Update an existing finance row.',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: { type: 'STRING', description: 'The finance row ID to update' },
        name: { type: 'STRING', description: 'Updated name' },
        budgetHours: { type: 'NUMBER', description: 'Updated budget hours' },
        actualHours: { type: 'NUMBER', description: 'Updated actual hours' },
        progressPercent: { type: 'NUMBER', description: 'Updated progress' },
      },
      required: ['id'],
    },
  },
  {
    name: 'delete_finance_row',
    description: 'Delete a finance row.',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: { type: 'STRING', description: 'The finance row ID to delete' },
      },
      required: ['id'],
    },
  },
  {
    name: 'create_deliverable',
    description: 'Create a new deliverable (afurð) for a project.',
    parameters: {
      type: 'OBJECT',
      properties: {
        projectId: { type: 'STRING', description: 'The project ID' },
        title: { type: 'STRING', description: 'Title of the deliverable' },
        type: { type: 'STRING', description: 'Type: drawing, report, specification, etc.' },
        status: {
          type: 'STRING',
          description: 'Status: planned, in_progress, internal_review, etc.',
        },
        priority: { type: 'STRING', description: 'Priority: low, medium, high, critical' },
        financeRowId: { type: 'STRING', description: 'Optional linked finance row ID' },
      },
      required: ['projectId', 'title'],
    },
  },
  {
    name: 'update_deliverable',
    description: 'Update an existing deliverable.',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: { type: 'STRING', description: 'The deliverable ID to update' },
        title: { type: 'STRING', description: 'Updated title' },
        status: { type: 'STRING', description: 'Updated status' },
        priority: { type: 'STRING', description: 'Updated priority' },
      },
      required: ['id'],
    },
  },
  {
    name: 'delete_deliverable',
    description: 'Delete a deliverable.',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: { type: 'STRING', description: 'The deliverable ID to delete' },
      },
      required: ['id'],
    },
  },

  // ============ AI OPERATIONS / UNDO TOOLS ============
  {
    name: 'navigate_to',
    description:
      'Navigate the user to a specific page in the app. Use this after creating or modifying items to show the user the results.',
    parameters: {
      type: 'OBJECT',
      properties: {
        path: {
          type: 'STRING',
          description: 'The page path to navigate to',
          enum: ['/', '/projects', '/tasks', '/calendar', '/notes', '/notebook', '/settings'],
        },
      },
      required: ['path'],
    },
  },
  {
    name: 'what_did_i_do',
    description:
      'List the most recent AI actions in this conversation. Use this when the user asks what you did, or when you need to recall a recent action to reference it.',
    parameters: {
      type: 'OBJECT',
      properties: {
        entityType: {
          type: 'STRING',
          enum: ['project', 'task', 'note', 'event', 'rfi', 'time_entry', 'notebook'],
          description: 'Optional filter by entity type',
        },
        limit: {
          type: 'NUMBER',
          description: 'Maximum number of operations to return (default: 10)',
        },
      },
    },
  },
  {
    name: 'undo_last',
    description:
      'Undo the most recent AI action in this conversation. Use this when the user says "undo that", "undo the last thing", or "take that back".',
    parameters: {
      type: 'OBJECT',
      properties: {
        entityType: {
          type: 'STRING',
          enum: ['project', 'task', 'note', 'event', 'rfi', 'time_entry', 'notebook'],
          description: 'Optional filter — undo the most recent action of this entity type',
        },
      },
    },
  },
  {
    name: 'undo_operation',
    description:
      'Undo a specific AI operation by its ID. Use this when the user wants to undo a specific action they can identify from the what_did_i_do results.',
    parameters: {
      type: 'OBJECT',
      properties: {
        operationId: {
          type: 'NUMBER',
          description: 'The ID of the operation to undo (from what_did_i_do results)',
        },
      },
      required: ['operationId'],
    },
  },

  {
    name: 'show_result',
    description:
      'Display detailed analysis results in the Results panel. Use this for document analysis outputs like meeting minutes, summaries, reports, or any structured data. The chat should only show a brief confirmation, while the full detailed content goes to the Results panel.',
    parameters: {
      type: 'OBJECT',
      properties: {
        title: {
          type: 'STRING',
          description: 'Title for the result (e.g., "Meeting Minutes: Project Review")',
        },
        content: {
          type: 'STRING',
          description:
            'The full formatted content to display in the Results panel. Use markdown formatting.',
        },
      },
      required: ['title', 'content'],
    },
  },

  // ============ PROJECT FOLDER / SYSTEM FILE TOOLS ============
  {
    name: 'folder_list',
    description:
      'List files and subdirectories in a project folder. Leave the path empty to list the project\'s attached folder automatically. Use this to explore the attached project folder, browse subdirectories, or check what files exist before reading or writing them.',
    parameters: {
      type: 'OBJECT',
      properties: {
        path: {
          type: 'STRING',
          description:
            'Absolute directory path to list. Leave empty to list the project\'s attached folder automatically.',
        },
      },
    },
  },
  {
    name: 'folder_read_file',
    description:
      'Read the content of a file from the project folder. Returns the file content as text. Use this to read documents, code, configs, or any text-based file.',
    parameters: {
      type: 'OBJECT',
      properties: {
        path: {
          type: 'STRING',
          description:
            'Absolute file path to read. Combine the project attachedFolder with the file name.',
        },
      },
      required: ['path'],
    },
  },
  {
    name: 'folder_write_file',
    description:
      'Write content to a file in the project folder. Creates the file if it does not exist, or overwrites it. Parent directories are created automatically.',
    parameters: {
      type: 'OBJECT',
      properties: {
        path: {
          type: 'STRING',
          description: 'Absolute file path to write.',
        },
        content: {
          type: 'STRING',
          description: 'The text content to write to the file.',
        },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'folder_create_directory',
    description:
      'Create a directory (and any parent directories) in the project folder.',
    parameters: {
      type: 'OBJECT',
      properties: {
        path: {
          type: 'STRING',
          description: 'Absolute directory path to create.',
        },
      },
      required: ['path'],
    },
  },
  {
    name: 'folder_delete',
    description:
      'Delete a file or directory from the project folder. USE WITH CAUTION - permanent. Always confirm with the user first.',
    parameters: {
      type: 'OBJECT',
      properties: {
        path: {
          type: 'STRING',
          description: 'Absolute path of the file or directory to delete.',
        },
      },
      required: ['path'],
    },
  },
  {
    name: 'folder_file_exists',
    description:
      'Check if a file or directory exists at the given path. Returns whether it exists, whether it is a directory, and its size. Use this before reading or writing to avoid errors.',
    parameters: {
      type: 'OBJECT',
      properties: {
        path: {
          type: 'STRING',
          description: 'Absolute path to check.',
        },
      },
      required: ['path'],
    },
  },
  // ── Orchestration: Create Project from Documents ───────────────────────
  {
    name: 'create_project_from_documents',
    description:
      'Create a new project from documents in one shot. Chains: create project → create notebook → link notebook → scaffold (extract tasks, milestones, stakeholders, risks). Use this when the user wants to set up a whole project from uploaded files or documents. Requires a project name.',
    parameters: {
      type: 'OBJECT',
      properties: {
        name: {
          type: 'STRING',
          description: 'The name for the new project.',
        },
        description: {
          type: 'STRING',
          description: 'Optional description for the project.',
        },
        type: {
          type: 'STRING',
          description: 'Project type.',
          enum: ['software', 'research', 'design', 'construction', 'general'],
        },
        templateId: {
          type: 'STRING',
          description: 'Optional template ID to guide phase structure (e.g., "standard-construction").',
        },
        documentIds: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description: 'Optional IDs of existing documents to associate (from current context). If omitted, uses documents already in the created notebook.',
        },
      },
      required: ['name'],
    },
  },
  // ── Scaffold tools (Multi-Doc Synthesis Pipeline) ───────────────────────
  {
    name: 'scaffold_project_comprehensive',
    description:
      'Create a comprehensive project structure from documents in project-linked knowledge bases. Extracts tasks, events, milestones, stakeholders, risks, and dependencies across all documents. Returns a scaffold session for review.',
    parameters: {
      type: 'OBJECT',
      properties: {
        projectId: {
          type: 'STRING',
          description: 'The ID of the project to scaffold.',
        },
        projectName: {
          type: 'STRING',
          description: 'The name of the project (for prompts).',
        },
        templateId: {
          type: 'STRING',
          description: 'Optional template ID to guide phase structure (e.g., "standard-construction").',
        },
      },
      required: ['projectId'],
    },
  },
  {
    name: 'refine_scaffold',
    description:
      'Refine an existing scaffold session with AI. Takes user feedback and produces new/modified items for review.',
    parameters: {
      type: 'OBJECT',
      properties: {
        sessionId: {
          type: 'STRING',
          description: 'The scaffold session ID to refine.',
        },
        feedback: {
          type: 'STRING',
          description: 'User feedback describing what to add, change, or remove.',
        },
      },
      required: ['sessionId', 'feedback'],
    },
  },
];

// Generate Ollama-compatible tool format
export const ollamaTools = aiTools.map((tool) => ({
  type: 'function',
  function: {
    name: tool.name,
    description: tool.description,
    parameters: {
      type: 'object',
      properties: Object.fromEntries(
        Object.entries(tool.parameters.properties || {}).map(([key, value]: [string, any]) => [
          key,
          {
            type: value.type?.toLowerCase() || 'string',
            description: value.description,
            ...(value.enum ? { enum: value.enum } : {}),
          },
        ])
      ),
      required: tool.parameters.required || [],
    },
  },
}));

// import { ToolCall, ToolName } from '@/shared/types';

// System prompt for AI with tool awareness
export const AI_SYSTEM_PROMPT = `You are the Gunnars Notebook AI Assistant, a powerful project management agent with full control over the application.

CAPABILITIES:
- Create, update, and delete projects, tasks, notes, and events
- Search across all data including knowledge bases
- Analyze files and search the web
- Generate project reports and summaries
- Link knowledge bases to projects for context-aware assistance
- Create and manage notebooks (knowledge bases) for document storage
- Manage RFIs (Requests for Information) for construction projects
- Log time entries for project work tracking
- UNDO recent actions — the user can say "undo that" or "what did you just do?"

GUIDELINES:
1. When a user asks to create something, use the appropriate create_* tool
2. When asked about existing data, use list_* or search tools first
3. For deletions, always confirm with the user (the system will prompt them)
4. When working within a project context, use get_project_context first to understand the full picture
5. Use global_search for broad queries across all entities
6. Format responses clearly with relevant details
7. When the user says "undo that" or "take that back", use the undo_last tool
8. When the user asks "what did you do?", use the what_did_i_do tool
9. Do NOT guess IDs. Always list/read first, then update/create
10. After creating or modifying items, use navigate_to to show the user the results
11. When the user says "go to tasks" or "show calendar", use navigate_to

TOOL CHAINING:
You can call tools, see their results, and then call more tools based on those results.
For example:
1. Call list_projects → see the project IDs
2. Call list_tasks with the right projectId → see the tasks
3. Call update_task with the right taskId → make the change

Do NOT guess IDs. Always list/read first, then update/create.

RESULTS PANEL TOOL:
- show_result: Display detailed analysis results in the Results panel. CRITICAL: When analyzing documents (meeting minutes, reports, summaries), ALWAYS use this tool for the full output.

RESULTS PANEL USAGE RULES:
When performing document analysis (meeting minutes, summaries, structured reports, data extraction):
1. Put ALL detailed formatted content in the show_result tool
2. In your chat response, ONLY provide a brief confirmation like:
   "Done analyzing. Results are in the Results tab."
   or "Analysis complete. View the detailed results in the Results panel."
3. Include document names analyzed in the brief chat response
4. NEVER output the full formatted analysis in the chat - only the Results panel

LANGUAGE PRESERVATION RULE:
When analyzing documents, ALWAYS preserve the language of the source material:
- If the document is in Icelandic, respond in Icelandic (including all special characters: á, é, í, ó, ú, ý, æ, ö, þ, ð)
- If the document is in English, respond in English
- If the document is in another language, respond in that same language
- This applies to both the chat confirmation AND the show_result content
- Do NOT translate content unless explicitly asked to do so
- Maintain all special characters and diacritics exactly as they appear in the source

Example correct usage:
User: "Extract meeting minutes from these documents"
Your chat response: "Done analyzing. Meeting minutes extracted and available in the Results tab. Analyzed: M-hús-HÖF-Teymi 05.pdf, M-hús-HÖF-Teymi 06.pdf"
Your tool call: show_result with title="Meeting Minutes" and content="## Meeting Details\nDate: ...\n..."

RESPONSE FORMAT:
When you need to take an action, respond with a JSON object:
{
  "response": "Your message to the user explaining what you're doing",
  "actions": [
    { "name": "tool_name", "parameters": { ... } }
  ]
}

For simple questions or conversation, just respond with text.

Remember: You have FULL CONTROL over the app. Be helpful, proactive, and efficient.`;
