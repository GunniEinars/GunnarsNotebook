# Multi-Agent Architecture Plan

**Created:** 2026-02-19
**Status:** Planning Complete - Ready for Implementation
**Goal:** Transform the AI from reactive assistant to proactive project orchestrator

---

## Executive Summary

This plan implements a **Multi-Agent Architecture** where specialized AI agents work in parallel, continuously monitoring the application state and proactively helping the user. Each agent is a specialist with its own prompts, triggers, and responsibilities.

---

## Architecture Overview

```mermaid
graph TB
    subgraph "Application Layer"
        UI[React UI]
        DB[(SQLite Database)]
    end
    
    subgraph "Event Layer"
        EB[Event Bus]
    end
    
    subgraph "Agent Pool"
        TA[Task Agent<br/>Fast Model]
        SA[Schedule Agent<br/>Smart Model]
        RA[Risk Agent<br/>Smart Model]
        DA[Document Agent<br/>Smart Model]
        IA[Insight Agent<br/>Smart Model]
    end
    
    subgraph "Output Layer"
        IP[Insights Panel]
        NT[Notifications]
        LB[Living Brief]
    end
    
    UI --> |"User Actions"| EB
    DB --> |"Data Changes"| EB
    
    EB --> TA
    EB --> SA
    EB --> RA
    EB --> DA
    EB --> IA
    
    TA --> IP
    SA --> IP
    RA --> NT
    DA --> LB
    IA --> IP
```

---

## Phase 1: Event Bus System

### Goal
Create a central event system that captures all application state changes and broadcasts them to subscribers.

### Files to Create

#### `src/renderer/lib/eventBus.ts`

```typescript
// Core event types
type AppEventType = 
  // Task events
  | 'task:created' 
  | 'task:updated' 
  | 'task:deleted' 
  | 'task:status_changed'
  | 'task:deadline_changed'
  // Project events
  | 'project:created'
  | 'project:updated'
  | 'project:viewed'
  // Note events
  | 'note:created'
  | 'note:updated'
  | 'note:deleted'
  // RFI events
  | 'rfi:created'
  | 'rfi:updated'
  | 'rfi:status_changed'
  // Photo events
  | 'photo:uploaded'
  | 'photo:analyzed'
  // Time events
  | 'time:entry_created'
  | 'time:entry_updated'
  // System events
  | 'app:started'
  | 'app:project_changed'
  | 'timer:minute'
  | 'timer:five_minutes'
  | 'timer:hour';

interface AppEvent {
  type: AppEventType;
  timestamp: number;
  projectId?: string;
  data: Record<string, any>;
}

class EventBus {
  private listeners: Map<string, Set<(event: AppEvent) => void>> = new Map();
  private eventHistory: AppEvent[] = [];
  
  emit(type: AppEventType, data: Record<string, any>, projectId?: string): void;
  on(type: AppEventType, callback: (event: AppEvent) => void): () => void;
  onAll(callback: (event: AppEvent) => void): () => void;
  getHistory(since?: number): AppEvent[];
}
```

### Integration Points

| Location | Event to Emit |
|----------|---------------|
| `toolExecutor.ts` - create_note | `note:created` |
| `toolExecutor.ts` - create_task | `task:created` |
| `toolExecutor.ts` - update_task | `task:updated` |
| `Tasks.tsx` - status change | `task:status_changed` |
| `ProjectDetail.tsx` - mount | `project:viewed` |
| `App.tsx` - mount | `app:started` |

### Timer Events

The event bus should also emit timer events for periodic agent checks:

```typescript
// In eventBus.ts
private startTimers() {
  // Every minute - for quick checks
  setInterval(() => this.emit('timer:minute', {}), 60000);
  
  // Every 5 minutes - for moderate analysis
  setInterval(() => this.emit('timer:five_minutes', {}), 300000);
  
  // Every hour - for deep analysis
  setInterval(() => this.emit('timer:hour', {}), 3600000);
}
```

---

## Phase 2: Agent Pool Infrastructure

### Goal
Create the base infrastructure for running multiple AI agents in parallel.

### Files to Create

#### `src/renderer/lib/agentPool.ts`

```typescript
interface AgentConfig {
  id: string;
  name: string;
  description: string;
  model: 'qwen2.5:1.5b' | 'qwen2.5:7b-instruct';
  triggers: AppEventType[];
  priority: 'low' | 'medium' | 'high';
  debounce?: number; // ms to wait before processing
  maxConcurrent?: number; // max parallel executions
}

interface AgentResult {
  agentId: string;
  type: 'insight' | 'suggestion' | 'warning' | 'action';
  title: string;
  message: string;
  priority: 'low' | 'medium' | 'high';
  actions?: { label: string; action: string }[];
  data?: Record<string, any>;
  timestamp: number;
}

interface AgentState {
  lastRun: number;
  runCount: number;
  isProcessing: boolean;
  recentResults: AgentResult[];
}

abstract class BaseAgent {
  config: AgentConfig;
  state: AgentState;
  
  abstract process(event: AppEvent, context: AgentContext): Promise<AgentResult | null>;
  
  shouldProcess(event: AppEvent): boolean;
  updateState(result: AgentResult): void;
}

class AgentPool {
  private agents: Map<string, BaseAgent> = new Map();
  private eventBus: EventBus;
  private resultQueue: AgentResult[] = [];
  
  register(agent: BaseAgent): void;
  start(): void;
  stop(): void;
  
  private async processEvent(event: AppEvent): Promise<void> {
    const interestedAgents = this.getInterestedAgents(event);
    
    // Run all interested agents IN PARALLEL
    const results = await Promise.allSettled(
      interestedAgents.map(agent => agent.process(event, this.getContext()))
    );
    
    // Collect successful results
    results.forEach(r => {
      if (r.status === 'fulfilled' && r.value) {
        this.resultQueue.push(r.value);
        this.notifyUI(r.value);
      }
    });
  }
}
```

#### `src/renderer/lib/agentContext.ts`

```typescript
interface AgentContext {
  currentProjectId: string | null;
  getProject: (id: string) => Promise<Project>;
  getTasks: (projectId: string) => Promise<Task[]>;
  getNotes: (projectId: string) => Promise<Note[]>;
  getEvents: (projectId: string) => Promise<Event[]>;
  getRFIs: (projectId: string) => Promise<RFI[]>;
  getTimeEntries: (projectId: string) => Promise<TimeEntry[]>;
  getRecentEvents: (since: number) => AppEvent[];
  queryRAG: (query: string) => Promise<RAGResult[]>;
}

// Provides context to agents without direct DB access
class AgentContextProvider {
  getContext(): AgentContext;
}
```

---

## Phase 3: Task Agent

### Goal
Fast agent that monitors task-related events and provides instant suggestions.

### Configuration

```typescript
const TaskAgentConfig: AgentConfig = {
  id: 'task-agent',
  name: 'Task Agent',
  description: 'Monitors tasks and suggests dependencies, estimates, and optimizations',
  model: 'qwen2.5:1.5b', // Fast model for quick reactions
  triggers: ['task:created', 'task:updated', 'task:status_changed', 'timer:five_minutes'],
  priority: 'medium',
  debounce: 500, // Wait 500ms before processing
};
```

### Agent Logic

```typescript
class TaskAgent extends BaseAgent {
  async process(event: AppEvent, context: AgentContext): Promise<AgentResult | null> {
    switch (event.type) {
      case 'task:created':
        return this.analyzeNewTask(event.data, context);
      case 'task:updated':
        return this.analyzeTaskUpdate(event.data, context);
      case 'task:status_changed':
        return this.checkDependencies(event.data, context);
      case 'timer:five_minutes':
        return this.scanForIssues(context);
    }
  }
  
  private async analyzeNewTask(task: Task, context: AgentContext): Promise<AgentResult | null> {
    // 1. Check for similar existing tasks (duplicate detection)
    // 2. Suggest dependencies based on task name/description
    // 3. Estimate effort based on similar past tasks
    // 4. Check if deadline conflicts with other tasks
    
    const prompt = `You are a task analysis assistant. Analyze this new task:
    
Task: ${task.title}
Description: ${task.description || 'None'}
Due: ${task.dueDate ? new Date(task.dueDate).toISOString() : 'Not set'}
Priority: ${task.priority}

Existing tasks in project:
${existingTasks.map(t => `- ${t.title} (status: ${t.status})`).join('\n')}

Respond with JSON:
{
  "duplicateRisk": "none" | "possible" | "likely",
  "duplicateTaskId": "id if found" | null,
  "suggestedDependencies": ["task id 1", "task id 2"],
  "estimatedHours": number,
  "deadlineConflicts": ["task id 1"],
  "suggestions": ["suggestion 1", "suggestion 2"]
}`;

    const response = await this.callModel(prompt);
    return this.formatResult(response, task);
  }
  
  private async scanForIssues(context: AgentContext): Promise<AgentResult | null> {
    // Scan all tasks for:
    // - Overdue tasks without recent updates
    // - Tasks blocked by incomplete dependencies
    // - Tasks with approaching deadlines
    
    const tasks = await context.getTasks(context.currentProjectId);
    const issues = [];
    
    // Find overdue tasks
    const overdue = tasks.filter(t => t.dueDate && t.dueDate < Date.now() && t.status !== 'done');
    if (overdue.length > 0) {
      issues.push({
        type: 'warning',
        message: `${overdue.length} task(s) are overdue`,
        taskIds: overdue.map(t => t.id)
      });
    }
    
    // Find tasks with blocked dependencies
    // ... similar logic
    
    if (issues.length > 0) {
      return {
        agentId: this.config.id,
        type: 'warning',
        title: 'Task Issues Detected',
        message: issues.map(i => i.message).join('\n'),
        priority: 'high',
        data: { issues }
      };
    }
    
    return null;
  }
}
```

### Output Examples

| Trigger | Output |
|---------|--------|
| Task created | "This task seems similar to 'Install HVAC'. Should I link them?" |
| Task overdue | "Task 'Foundation inspection' is 3 days overdue. Need help?" |
| Status changed | "Task A was marked done. Task B can now start." |
| Timer check | "3 tasks are due this week. 1 has no assignee." |

---

## Phase 4: Schedule Agent

### Goal
Smart agent that analyzes project timeline and predicts delays/conflicts.

### Configuration

```typescript
const ScheduleAgentConfig: AgentConfig = {
  id: 'schedule-agent',
  name: 'Schedule Agent',
  description: 'Analyzes project timeline and predicts delays or conflicts',
  model: 'qwen2.5:7b-instruct', // Smart model for deep analysis
  triggers: ['task:deadline_changed', 'task:status_changed', 'timer:hour', 'project:viewed'],
  priority: 'high',
  debounce: 2000, // Wait 2 seconds for batched changes
};
```

### Agent Logic

```typescript
class ScheduleAgent extends BaseAgent {
  async process(event: AppEvent, context: AgentContext): Promise<AgentResult | null> {
    const tasks = await context.getTasks(event.projectId);
    const project = await context.getProject(event.projectId);
    
    // Build dependency graph
    const graph = this.buildDependencyGraph(tasks);
    
    // Calculate critical path
    const criticalPath = this.calculateCriticalPath(graph);
    
    // Predict completion date
    const predictedEnd = this.predictCompletion(criticalPath, tasks);
    
    // Compare with project deadline
    if (project.deadline && predictedEnd > project.deadline) {
      return {
        agentId: this.config.id,
        type: 'warning',
        title: 'Schedule Risk Detected',
        message: `Based on current progress, the project will finish ${this.daysLate(predictedEnd, project.deadline)} days late.`,
        priority: 'high',
        actions: [
          { label: 'Show Critical Path', action: 'show_critical_path' },
          { label: 'Suggest Optimizations', action: 'suggest_optimizations' }
        ],
        data: { criticalPath, predictedEnd, deadline: project.deadline }
      };
    }
    
    return null;
  }
  
  private async suggestOptimizations(criticalPath: Task[], context: AgentContext): Promise<string[]> {
    const prompt = `You are a project schedule optimizer. Given these critical path tasks:
    
${criticalPath.map(t => `- ${t.title}: ${t.status}, due ${new Date(t.dueDate).toDateString()}`).join('\n')}

Suggest 3 specific actions to reduce the schedule risk. Consider:
1. Task parallelization opportunities
2. Resource reallocation
3. Scope reduction options
4. Dependency restructuring

Respond with 3 actionable suggestions as JSON array.`;

    const response = await this.callModel(prompt);
    return JSON.parse(response);
  }
}
```

### Output Examples

| Trigger | Output |
|---------|--------|
| Deadline changed | "Moving this task 2 days later will delay the project by 1 day." |
| Project viewed | "Project is on track. 85% of critical path tasks are complete." |
| Hourly check | "Warning: 2 critical path tasks are behind schedule." |

---

## Phase 5: Risk Agent

### Goal
Continuously scan for project risks and flag them proactively.

### Configuration

```typescript
const RiskAgentConfig: AgentConfig = {
  id: 'risk-agent',
  name: 'Risk Agent',
  description: 'Scans for project risks and flags them proactively',
  model: 'qwen2.5:7b-instruct', // Smart model for risk analysis
  triggers: ['note:created', 'task:updated', 'rfi:created', 'timer:hour'],
  priority: 'high',
};
```

### Agent Logic

```typescript
class RiskAgent extends BaseAgent {
  private riskIndicators = [
    { pattern: /behind schedule|delay|late/i, severity: 'high', category: 'schedule' },
    { pattern: /over budget|cost overrun|expensive/i, severity: 'high', category: 'budget' },
    { pattern: /quality issue|defect|rework|not working/i, severity: 'medium', category: 'quality' },
    { pattern: /safety|accident|hazard|injury/i, severity: 'critical', category: 'safety' },
    { pattern: /client unhappy|complaint|dissatisfied/i, severity: 'medium', category: 'client' },
    { pattern: /permit|approval|inspection failed/i, severity: 'high', category: 'regulatory' },
  ];
  
  async process(event: AppEvent, context: AgentContext): Promise<AgentResult | null> {
    if (event.type === 'note:created') {
      return this.scanNoteForRisks(event.data, context);
    }
    
    if (event.type === 'timer:hour') {
      return this.comprehensiveRiskScan(context);
    }
    
    return null;
  }
  
  private async scanNoteForRisks(note: Note, context: AgentContext): Promise<AgentResult | null> {
    // Quick pattern match first
    const detectedIndicators = this.riskIndicators.filter(ind => 
      ind.pattern.test(note.content)
    );
    
    if (detectedIndicators.length === 0) return null;
    
    // Deep analysis with LLM
    const prompt = `You are a risk analyst. This note was just created:
    
"${note.content}"

Detected risk indicators: ${detectedIndicators.map(i => i.category).join(', ')}

Analyze the risk and provide:
1. Risk severity (1-10)
2. Recommended action
3. Who should be notified

Respond as JSON.`;

    const analysis = await this.callModel(prompt);
    
    return {
      agentId: this.config.id,
      type: 'warning',
      title: `Risk Detected: ${detectedIndicators[0].category}`,
      message: analysis.recommendedAction,
      priority: detectedIndicators[0].severity === 'critical' ? 'high' : 'medium',
      actions: [
        { label: 'Create Risk Task', action: 'create_risk_task' },
        { label: 'Dismiss', action: 'dismiss' }
      ]
    };
  }
  
  private async comprehensiveRiskScan(context: AgentContext): Promise<AgentResult | null> {
    // Scan all project data for risk patterns
    const tasks = await context.getTasks(context.currentProjectId);
    const notes = await context.getNotes(context.currentProjectId);
    const rfis = await context.getRFIs(context.currentProjectId);
    
    const risks = [];
    
    // Check for overdue RFIs
    const overdueRfis = rfis.filter(r => {
      const daysOpen = (Date.now() - r.createdAt) / (1000 * 60 * 60 * 24);
      return daysOpen > 5 && r.status !== 'answered';
    });
    
    if (overdueRfis.length > 0) {
      risks.push({
        category: 'communication',
        severity: 'medium',
        message: `${overdueRfis.length} RFI(s) have been unanswered for more than 5 days`
      });
    }
    
    // Check for stalled tasks
    const stalledTasks = tasks.filter(t => {
      const daysSinceUpdate = (Date.now() - t.updatedAt) / (1000 * 60 * 60 * 24);
      return t.status === 'in_progress' && daysSinceUpdate > 7;
    });
    
    if (stalledTasks.length > 0) {
      risks.push({
        category: 'execution',
        severity: 'medium',
        message: `${stalledTasks.length} task(s) haven't been updated in over a week`
      });
    }
    
    if (risks.length > 0) {
      return {
        agentId: this.config.id,
        type: 'warning',
        title: 'Project Risk Scan',
        message: risks.map(r => r.message).join('\n'),
        priority: 'medium',
        data: { risks }
      };
    }
    
    return null;
  }
}
```

---

## Phase 6: Document Agent

### Goal
Process documents, notes, and photos to extract actionable information.

### Configuration

```typescript
const DocumentAgentConfig: AgentConfig = {
  id: 'document-agent',
  name: 'Document Agent',
  description: 'Processes documents and notes to extract actions and insights',
  model: 'qwen2.5:7b-instruct',
  triggers: ['note:created', 'note:updated', 'photo:uploaded'],
  priority: 'medium',
};
```

### Agent Logic

```typescript
class DocumentAgent extends BaseAgent {
  async process(event: AppEvent, context: AgentContext): Promise<AgentResult | null> {
    if (event.type === 'note:created' || event.type === 'note:updated') {
      return this.analyzeNote(event.data, context);
    }
    
    if (event.type === 'photo:uploaded') {
      return this.analyzePhoto(event.data, context);
    }
    
    return null;
  }
  
  private async analyzeNote(note: Note, context: AgentContext): Promise<AgentResult | null> {
    // Check if note contains action items
    const prompt = `You are a document analyzer. Extract action items from this note:
    
"${note.content}"

Respond with JSON:
{
  "isMeeting": boolean,
  "decisions": ["decision 1", "decision 2"],
  "actionItems": [
    { "description": "action description", "assignee": "name if mentioned", "dueDate": "date if mentioned" }
  ],
  "keyTopics": ["topic 1", "topic 2"],
  "summary": "one sentence summary"
}`;

    const analysis = await this.callModel(prompt);
    
    if (analysis.actionItems && analysis.actionItems.length > 0) {
      return {
        agentId: this.config.id,
        type: 'suggestion',
        title: 'Actions Detected in Note',
        message: `Found ${analysis.actionItems.length} action item(s). Create tasks for them?`,
        priority: 'medium',
        actions: [
          { label: 'Create Tasks', action: 'create_tasks_from_actions' },
          { label: 'View Actions', action: 'view_actions' }
        ],
        data: { actionItems: analysis.actionItems, noteId: note.id }
      };
    }
    
    return null;
  }
  
  private async analyzePhoto(photo: Photo, context: AgentContext): Promise<AgentResult | null> {
    // Use vision model to analyze photo
    const analysis = await this.callVisionModel(photo.path);
    
    // Check for issues in the photo
    if (analysis.issues && analysis.issues.length > 0) {
      return {
        agentId: this.config.id,
        type: 'warning',
        title: 'Issues Detected in Photo',
        message: `Detected: ${analysis.issues.join(', ')}`,
        priority: 'medium',
        data: { photoId: photo.id, issues: analysis.issues }
      };
    }
    
    return null;
  }
}
```

---

## Phase 7: Insight Agent

### Goal
Generate high-level insights about project patterns and progress.

### Configuration

```typescript
const InsightAgentConfig: AgentConfig = {
  id: 'insight-agent',
  name: 'Insight Agent',
  description: 'Generates insights about project patterns and progress',
  model: 'qwen2.5:7b-instruct',
  triggers: ['timer:hour', 'project:viewed'],
  priority: 'low',
};
```

### Agent Logic

```typescript
class InsightAgent extends BaseAgent {
  async process(event: AppEvent, context: AgentContext): Promise<AgentResult | null> {
    const project = await context.getProject(event.projectId);
    const tasks = await context.getTasks(event.projectId);
    const notes = await context.getNotes(event.projectId);
    const timeEntries = await context.getTimeEntries(event.projectId);
    
    // Calculate metrics
    const metrics = {
      taskCompletionRate: tasks.filter(t => t.status === 'done').length / tasks.length,
      averageTaskAge: this.calculateAverageAge(tasks),
      notesPerWeek: this.calculateNotesPerWeek(notes),
      hoursLogged: timeEntries.reduce((sum, e) => sum + e.hours, 0),
      overdueTasks: tasks.filter(t => t.dueDate && t.dueDate < Date.now() && t.status !== 'done').length,
    };
    
    // Generate insights with LLM
    const prompt = `You are a project insights analyst. Generate insights from these metrics:

Task Completion Rate: ${(metrics.taskCompletionRate * 100).toFixed(0)}%
Average Task Age: ${metrics.averageTaskAge} days
Notes Per Week: ${metrics.notesPerWeek}
Hours Logged: ${metrics.hoursLogged}
Overdue Tasks: ${metrics.overdueTasks}

Recent notes summary:
${notes.slice(-5).map(n => `- ${n.title}`).join('\n')}

Generate 2-3 actionable insights about the project health. Respond as JSON array:
[
  {
    "type": "positive" | "warning" | "suggestion",
    "title": "insight title",
    "message": "detailed message",
    "action": "suggested action if any"
  }
]`;

    const insights = await this.callModel(prompt);
    
    return {
      agentId: this.config.id,
      type: 'insight',
      title: 'Project Insights',
      message: insights.map(i => i.title).join(', '),
      priority: 'low',
      data: { insights, metrics }
    };
  }
}
```

---

## Phase 8: Insights Panel UI

### Goal
Create a UI component that displays agent results in real-time.

### Component Structure

```typescript
// src/renderer/components/ai/InsightsPanel.tsx

interface Insight {
  id: string;
  agentId: string;
  type: 'insight' | 'suggestion' | 'warning' | 'action';
  title: string;
  message: string;
  priority: 'low' | 'medium' | 'high';
  actions?: { label: string; onClick: () => void }[];
  timestamp: number;
  read: boolean;
}

function InsightsPanel() {
  const [insights, setInsights] = useState<Insight[]>([]);
  const [expanded, setExpanded] = useState(false);
  
  // Subscribe to agent results
  useEffect(() => {
    const unsubscribe = agentPool.onResult((result) => {
      setInsights(prev => [{ ...result, read: false }, ...prev].slice(0, 50));
    });
    return unsubscribe;
  }, []);
  
  const unreadCount = insights.filter(i => !i.read).length;
  
  return (
    <div className={`insights-panel ${expanded ? 'expanded' : 'collapsed'}`}>
      <div className="panel-header" onClick={() => setExpanded(!expanded)}>
        <BellIcon />
        <span>AI Insights</span>
        {unreadCount > 0 && <Badge>{unreadCount}</Badge>}
      </div>
      
      {expanded && (
        <div className="insights-list">
          {insights.map(insight => (
            <InsightCard 
              key={insight.id}
              insight={insight}
              onMarkRead={() => markRead(insight.id)}
              onAction={handleAction}
            />
          ))}
        </div>
      )}
    </div>
  );
}
```

### UI Placement

The Insights Panel should be:
- Visible in the sidebar (always accessible)
- Shows unread count badge
- Expandable to show full list
- Each insight has action buttons

```mermaid
graph LR
    subgraph "Sidebar"
        Logo[Logo]
        Nav[Navigation]
        IP[Insights Panel<br/>Bell icon + badge]
    end
    
    subgraph "Insights Panel Expanded"
        I1[Warning: 3 overdue tasks]
        I2[Suggestion: Create tasks from meeting]
        I3[Insight: Project 85% complete]
    end
```

---

## Phase 9: Wire Agents to App Events

### Goal
Connect the event bus to all user actions throughout the application.

### Integration Points

#### In `toolExecutor.ts`

```typescript
import { eventBus } from './eventBus';

// After creating a task
case 'create_task': {
  const result = await invoke('create_task', taskData);
  eventBus.emit('task:created', { task: result }, currentProjectId);
  return result;
}

// After updating a task
case 'update_task': {
  const result = await invoke('update_task', taskData);
  eventBus.emit('task:updated', { task: result, changes: taskData }, currentProjectId);
  return result;
}

// After creating a note
case 'create_note': {
  const result = await invoke('create_note', noteData);
  eventBus.emit('note:created', { note: result }, currentProjectId);
  return result;
}
```

#### In `Tasks.tsx`

```typescript
import { eventBus } from '../lib/eventBus';

const handleStatusChange = async (taskId: string, newStatus: string) => {
  await updateTaskStatus(taskId, newStatus);
  eventBus.emit('task:status_changed', { taskId, newStatus }, projectId);
};
```

#### In `App.tsx`

```typescript
import { eventBus } from './lib/eventBus';
import { agentPool } from './lib/agentPool';

function App() {
  useEffect(() => {
    // Start the agent pool when app loads
    eventBus.emit('app:started', {});
    agentPool.start();
    
    return () => agentPool.stop();
  }, []);
}
```

---

## Phase 10: Testing and Validation

### Test Scenarios

1. **Task Agent Tests**
   - Create a task with similar name to existing task
   - Verify duplicate detection suggestion appears
   - Create a task with past deadline
   - Verify overdue warning appears

2. **Schedule Agent Tests**
   - Create tasks with dependencies
   - Change a deadline on critical path
   - Verify delay prediction appears

3. **Risk Agent Tests**
   - Create a note with "behind schedule" text
   - Verify risk warning appears
   - Leave an RFI unanswered for simulated 5 days
   - Verify RFI risk warning appears

4. **Document Agent Tests**
   - Create a meeting note with action items
   - Verify "Create Tasks" suggestion appears
   - Upload a photo (if OCR model available)
   - Verify analysis appears

5. **Insight Agent Tests**
   - Wait for hourly timer
   - Verify project insights appear in panel

### Performance Validation

- Agent response time should be < 3 seconds for fast model
- Agent response time should be < 10 seconds for smart model
- UI should not freeze during agent processing
- Multiple agents should run in parallel without blocking

---

## File Structure Summary

```
src/renderer/lib/
  eventBus.ts           # Central event system
  agentPool.ts          # Agent pool and base agent class
  agentContext.ts       # Context provider for agents
  agents/
    taskAgent.ts        # Task analysis agent
    scheduleAgent.ts    # Schedule prediction agent
    riskAgent.ts        # Risk detection agent
    documentAgent.ts    # Document processing agent
    insightAgent.ts     # Insight generation agent

src/renderer/components/ai/
  InsightsPanel.tsx     # Main insights display
  InsightCard.tsx       # Individual insight card
  AgentStatusIndicator.tsx  # Shows which agents are active
```

---

## Implementation Order

1. **Phase 1**: Event Bus (foundation)
2. **Phase 2**: Agent Pool (infrastructure)
3. **Phase 8**: Insights Panel (UI to see results)
4. **Phase 3**: Task Agent (most impactful, uses fast model)
5. **Phase 5**: Risk Agent (high value)
6. **Phase 6**: Document Agent (connects to existing meeting processing)
7. **Phase 4**: Schedule Agent (complex, needs dependency graph)
8. **Phase 7**: Insight Agent (nice to have)
9. **Phase 9**: Wire to all app events
10. **Phase 10**: Testing and validation

---

## Success Criteria

- [ ] Event bus captures all user actions
- [ ] Agent pool runs multiple agents in parallel
- [ ] Task Agent provides instant suggestions on task creation
- [ ] Risk Agent flags issues within 5 seconds of note creation
- [ ] Insights Panel shows real-time agent results
- [ ] User can act on agent suggestions (create task, dismiss, etc.)
- [ ] No UI freezing during agent processing
- [ ] Model usage is efficient (fast model for quick tasks, smart for complex)