/**
 * App Help System - AI-powered application guidance
 * 
 * This module provides help content that the AI can use to answer
 * user questions about the application.
 */

export interface HelpTopic {
  id: string;
  keywords: string[];
  title: string;
  content: string;
  steps?: string[];
}

export const APP_HELP_TOPICS: HelpTopic[] = [
  {
    id: 'upload_documents',
    keywords: ['upload', 'upload files', 'add documents', 'import', 'notebook', 'knowledge base', 'documents'],
    title: 'Uploading Documents to Knowledge Base',
    content: `You can upload documents to a Knowledge Base for AI analysis and comparison.`,
    steps: [
      '1. Navigate to the Notebook section in the sidebar',
      '2. Click on the Knowledge Base you want to add documents to',
      '3. Click the "Add Documents" or "Upload" button',
      '4. Select files from your computer (PDF, DOCX, images, etc.)',
      '5. Wait for upload and embedding to complete',
      '6. The documents are now searchable and can be compared by AI'
    ]
  },
  {
    id: 'compare_meeting_notes',
    keywords: ['compare', 'meeting notes', 'meeting minutes', 'analysis', 'compare documents', 'find differences'],
    title: 'Comparing Meeting Notes',
    content: `You can ask AI to compare meeting notes across different dates to track progress and changes.`,
    steps: [
      '1. Upload meeting notes to a Knowledge Base',
      '2. Open the chat in that Knowledge Base',
      '3. Ask: "Compare the meeting notes from [date1] and [date2]"',
      '4. AI will analyze both documents and highlight changes',
      '5. Ask follow-up questions about specific items'
    ]
  },
  {
    id: 'create_task',
    keywords: ['create task', 'add task', 'new task', 'todo', 'deadline', 'assign'],
    title: 'Creating Tasks',
    content: `Tasks help you track work items with deadlines and assignments.`,
    steps: [
      '1. Navigate to Tasks or open a Project',
      '2. Click "Add Task" or the + button',
      '3. Enter task title and description',
      '4. Set priority (High/Medium/Low)',
      '5. Set due date if needed',
      '6. Save the task'
    ]
  },
  {
    id: 'create_note',
    keywords: ['create note', 'add note', 'new note', 'documentation', 'meeting notes'],
    title: 'Creating Notes',
    content: `Notes document project details, decisions, and meeting minutes.`,
    steps: [
      '1. Navigate to Notes section',
      '2. Click "New Note" or the + button',
      '3. Enter title and content',
      '4. Use rich text formatting if needed',
      '5. Save the note'
    ]
  },
  {
    id: 'track_time',
    keywords: ['time tracking', 'track time', 'hours', 'work hours', 'time log'],
    title: 'Time Tracking',
    content: `Track time spent on project tasks for cost calculation and billing.`,
    steps: [
      '1. Open a Project',
      '2. Go to the Time tab',
      '3. Click "Add Time Entry"',
      '4. Select task (optional)',
      '5. Enter hours and description',
      '6. Save the entry'
    ]
  },
  {
    id: 'manage_rfi',
    keywords: ['RFI', 'request for information', 'submittal', 'question', 'response'],
    title: 'Managing RFIs',
    content: `RFIs track questions and responses between project stakeholders.`,
    steps: [
      '1. Open a Project',
      '2. Go to the RFI tab',
      '3. Click "New RFI"',
      '4. Fill in question details and recipient',
      '5. Track status (Open/Answered/Closed)',
      '6. Add response when received'
    ]
  },
  {
    id: 'view_gantt',
    keywords: ['gantt', 'timeline', 'schedule', 'project timeline', 'visual schedule'],
    title: 'Viewing Gantt Chart',
    content: `Gantt charts visualize project tasks and timelines.`,
    steps: [
      '1. Open a Project',
      '2. Click on the Gantt tab',
      '3. View tasks as horizontal bars',
      '4. Drag to adjust dates',
      '5. See dependencies as arrows'
    ]
  },
  {
    id: 'upload_photos',
    keywords: ['photo', 'photos', 'upload photo', 'site photo', 'documentation', 'progress'],
    title: 'Uploading Site Photos',
    content: `Document project progress with site photos.`,
    steps: [
      '1. Open a Project',
      '2. Go to the Photos tab',
      '3. Click "Add Photos"',
      '4. Select photos from your device',
      '5. Add captions and date',
      '6. Photos are analyzed by AI for context'
    ]
  },
  {
    id: 'view_insights',
    keywords: ['insights', 'AI insight', 'analysis', 'recommendations', 'suggestions'],
    title: 'Viewing AI Insights',
    content: `AI provides proactive insights about your projects.`,
    steps: [
      '1. Look for the Insights Panel in bottom-right corner',
      '2. Click to expand the panel',
      '3. View generated insights and recommendations',
      '4. Click action buttons to act on insights',
      '5. Insights update automatically based on project data'
    ]
  },
  {
    id: 'ask_ai',
    keywords: ['ask AI', 'chat', 'question', 'AI help', 'assistant', 'query'],
    title: 'Asking the AI Assistant',
    content: `You can ask questions about your projects and documents using natural language.`,
    steps: [
      '1. Open the Notebook section',
      '2. Select a Knowledge Base or start a general chat',
      '3. Type your question in the chat box',
      '4. Enable reasoning mode (purple icon) for complex questions',
      '5. AI will search your documents and provide answers',
      '6. Ask follow-up questions for more detail'
    ]
  },
  {
    id: 'project_brief',
    keywords: ['brief', 'project brief', 'scope', 'objectives', 'goals'],
    title: 'Managing Project Brief',
    content: `The Project Brief captures project scope, objectives, and key information.`,
    steps: [
      '1. Open a Project',
      '2. Go to the Brief tab',
      '3. View or edit project scope',
      '4. Add objectives and deliverables',
      '5. AI can help generate brief content'
    ]
  },
  {
    id: 'risks',
    keywords: ['risk', 'risks', 'risk management', 'issues', 'problems'],
    title: 'Managing Risks',
    content: `Track and manage project risks including schedule, budget, and safety issues.`,
    steps: [
      '1. AI automatically detects risks from your data',
      '2. View risks in the Insights Panel',
      '3. Create tasks to address risks',
      '4. Track risk status over time',
      '5. Get alerts when new risks are detected'
    ]
  }
];

/**
 * Get help topic by keyword
 */
export function getHelpByKeyword(keyword: string): HelpTopic | null {
  const lower = keyword.toLowerCase();
  
  for (const topic of APP_HELP_TOPICS) {
    for (const kw of topic.keywords) {
      if (lower.includes(kw)) {
        return topic;
      }
    }
  }
  
  return null;
}

/**
 * Format help topic as text for AI context
 */
export function formatHelpTopic(topic: HelpTopic): string {
  let text = `## ${topic.title}\n\n${topic.content}\n`;
  
  if (topic.steps && topic.steps.length > 0) {
    text += '\nSteps:\n' + topic.steps.join('\n');
  }
  
  return text;
}

/**
 * Get all help content formatted for AI context
 */
export function getAllHelpContent(): string {
  return APP_HELP_TOPICS.map(formatHelpTopic).join('\n\n---\n\n');
}

/**
 * System prompt for AI to answer app questions
 */
export const APP_HELP_SYSTEM_PROMPT = `You are a helpful assistant for GunnarsNotebook, a construction project management application.

When users ask questions about how to use the app, use the provided help documentation to give accurate, step-by-step guidance.

Key features you can help with:
- Uploading and managing documents in Knowledge Bases
- Creating and tracking tasks, notes, RFIs
- Time tracking and cost management
- Viewing project timelines (Gantt charts)
- Uploading and analyzing site photos
- Understanding AI insights and recommendations
- Comparing meeting notes and documents
- Project brief management
- Risk identification and management

If you don't know the answer, suggest the user check the relevant section of the app or ask a more specific question.

When explaining steps, be clear and numbered.`;




