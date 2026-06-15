# Playbook Engine Implementation Plan

## Transforming GunnarsNotebook into a Proactive Construction PM Assistant

---

## Executive Summary

This plan implements a **Playbook Engine** that transforms the application from a reactive chat interface into a proactive construction PM assistant. The implementation follows the developer's recommendation: **80% workflow engine + 20% agentic layer** — keeping your existing FastPath + CRUD spine while adding bounded autonomous playbooks.

**Total Phases:** 4  
**Estimated Duration:** 3-4 weeks  
**Risk Level:** Low (phased, non-breaking)

---

## Architectural Principles

### AI Mode Compliance (Critical)

All playbook execution MUST respect the user's AI mode setting from `useAiSettingsStore`:

| Mode                        | Behavior                                                                                                                                 |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **ollama** (Local Only)     | Use Ollama only. No cloud calls. If model fails, show error.                                                                             |
| **hybrid**                  | Use Ollama for light tasks (routing, simple chat). Use cloud (OpenRouter/Gemini) for heavy work (document analysis, complex extraction). |
| **openrouter** (Cloud Only) | Use cloud models exclusively. No local fallback.                                                                                         |

Playbook Engine will implement this via a **ModelRouter** similar to the existing `agentController` routing logic.

---

## Phase 1: Playbook Engine Core (Foundation)

**Duration:** 4-5 days  
**Priority:** CRITICAL (blocks all other phases)  
**Risk:** Low

### Objectives

1. Create the Playbook Engine framework
2. Define playbook schema
3. Build execution engine with approval gates
4. Integrate with existing event bus

### Implementation Details

#### 1.1 Playbook Schema Definition

**New File:** `src/renderer/lib/playbooks/types.ts`

```typescript
interface PlaybookTrigger {
  type: 'manual' | 'scheduled' | 'event' | 'threshold';
  config: {
    schedule?: string; // cron expression
    event?: AppEventType; // event bus event
    threshold?: {
      field: string; // e.g., 'daysOverdue'
      operator: 'gt' | 'lt' | 'eq';
      value: number;
    };
  };
}

interface PlaybookStep {
  id: string;
  name: string;
  type: 'ai_analysis' | 'tool_call' | 'approval' | 'notification' | 'conditional';
  config: {
    model?: 'local' | 'cloud'; // AI mode override
    systemPrompt?: string;
    toolName?: string; // toolExecutor tool name
    toolArgs?: Record<string, any>;
    conditions?: {
      field: string;
      operator: 'eq' | 'contains' | 'exists';
      value: any;
    };
  };
  requiresApproval: boolean;
}

interface Playbook {
  id: string;
  name: string;
  description: string;
  category: 'rfi' | 'submittal' | 'meeting' | 'project' | 'weekly' | 'catchup';
  trigger: PlaybookTrigger;
  steps: PlaybookStep[];
  enabled: boolean;
}
```

#### 1.2 Playbook Engine Core

**New File:** `src/renderer/lib/playbooks/PlaybookEngine.ts`

```typescript
class PlaybookEngine {
  // Core methods
  async executePlaybook(playbookId: string, context: PlaybookContext): Promise<ExecutionResult>;
  async executeStep(step: PlaybookStep, context: PlaybookContext): Promise<StepResult>;
  async requestApproval(step: PlaybookStep, context: PlaybookContext): Promise<ApprovalResult>;

  // Management
  registerPlaybook(playbook: Playbook): void;
  unregisterPlaybook(playbookId: string): void;
  getPlaybooks(): Playbook[];
  getPlaybooksByCategory(category: string): Playbook[];

  // Triggers
  startScheduler(): void; // Runs periodic check
  onEvent(event: AppEvent): void; // Event bus listener
}
```

**Key Methods:**

| Method               | Purpose                                                 |
| -------------------- | ------------------------------------------------------- |
| `executePlaybook()`  | Runs full playbook with context, tracks execution state |
| `executeStep()`      | Executes single step, handles AI mode routing           |
| `requestApproval()`  | Pauses execution, requests user approval via UI         |
| `registerPlaybook()` | Registers new playbook at runtime                       |
| `startScheduler()`   | Starts periodic trigger checks                          |

#### 1.3 AI Mode Router Integration

**New File:** `src/renderer/lib/playbooks/modelRouter.ts`

```typescript
class PlaybookModelRouter {
  // Routes AI calls based on user settings + playbook requirements
  async executeWithRouting(
    prompt: string,
    systemPrompt: string,
    options: {
      preferLocal?: boolean; // Use local if possible
      preferCloud?: boolean; // Force cloud
      allowFallback?: boolean; // Fallback if primary unavailable
    }
  ): Promise<ModelResponse>;

  // Determines if playbook step should use local or cloud
  getModelForStep(step: PlaybookStep, userAiMode: AiMode): 'local' | 'cloud';
}
```

**Routing Logic:**

```
IF user mode = 'ollama'
  THEN use Ollama only (no fallback)

IF user mode = 'hybrid'
  IF step.config.model = 'local'
    THEN use Ollama (or fail gracefully)
  IF step.config.model = 'cloud'
    THEN use cloud (OpenRouter/Gemini)
  IF step.config.model not set
    THEN determine by complexity:
      - Simple (< 500 chars): use Ollama
      - Complex (≥ 500 chars, doc analysis): use cloud

IF user mode = 'openrouter'
  THEN use cloud only
```

#### 1.4 Playbook Store

**New File:** `src/renderer/store/usePlaybookStore.ts`

```typescript
interface PlaybookStore {
  // State
  playbooks: Playbook[];
  activeExecution: ExecutionState | null;
  pendingApprovals: ApprovalRequest[];

  // Actions
  registerPlaybook(playbook: Playbook): void;
  startExecution(playbookId: string, context: PlaybookContext): void;
  approveStep(stepId: string): void;
  rejectStep(stepId: string): void;
  cancelExecution(executionId: string): void;
}
```

### Deliverables

| File                                           | Purpose                  |
| ---------------------------------------------- | ------------------------ |
| `src/renderer/lib/playbooks/types.ts`          | Schema definitions       |
| `src/renderer/lib/playbooks/PlaybookEngine.ts` | Core execution engine    |
| `src/renderer/lib/playbooks/modelRouter.ts`    | AI mode routing          |
| `src/renderer/store/usePlaybookStore.ts`       | Zustand state management |
| `src/renderer/lib/playbooks/index.ts`          | Public exports           |

---

## Phase 2: Meeting Minutes → Actions Playbook (Validation)

**Duration:** 2-3 days  
**Priority:** HIGH (validates Phase 1)  
**Risk:** Low  
**Dependencies:** Phase 1 complete

### Objectives

1. Implement the first playbook using the Phase 1 framework
2. Extend existing meeting note processing
3. Validate end-to-end flow

### Implementation Details

#### 2.1 Playbook Definition

**New File:** `src/renderer/lib/playbooks/meetingMinutes.ts`

```typescript
export const meetingMinutesPlaybook: Playbook = {
  id: 'meeting-minutes-to-actions',
  name: 'Meeting Minutes → Action Items',
  description: 'Extract decisions, actions, owners, and deadlines from meeting notes',
  category: 'meeting',
  trigger: {
    type: 'event',
    config: {
      event: 'note:created',
    },
  },
  steps: [
    {
      id: 'analyze',
      name: 'Analyze meeting content',
      type: 'ai_analysis',
      config: {
        systemPrompt: `You are a construction project meeting analyzer.
Extract from the meeting notes:
1. DECISIONS made (what was decided)
2. ACTION ITEMS with owner and deadline
3. RISKS or ISSUES raised
4. NEXT MEETING date if mentioned

Return JSON: { decisions: [], actions: [{ task, owner, deadline }], risks: [], nextMeeting: string | null }`,
      },
      requiresApproval: false,
    },
    {
      id: 'confirm-actions',
      name: 'Confirm extracted actions',
      type: 'approval',
      config: {},
      requiresApproval: true, // PAUSES HERE
    },
    {
      id: 'create-tasks',
      name: 'Create task for each action item',
      type: 'tool_call',
      config: {
        toolName: 'create_task',
        toolArgs: {
          // Dynamically populated from analysis
        },
      },
      requiresApproval: false,
    },
    {
      id: 'create-note',
      name: 'Create meeting summary note',
      type: 'tool_call',
      config: {
        toolName: 'create_note',
        toolArgs: {},
      },
      requiresApproval: false,
    },
  ],
  enabled: true,
};
```

#### 2.2 Meeting Note Detection

The existing `processMeetingNoteWithAI` in `toolExecutor.ts` already detects meeting keywords. We'll extend this to trigger the playbook:

**Modification:** `src/renderer/lib/toolExecutor.ts` (around line 480)

```typescript
// After detecting meeting note
if (isMeetingNote) {
  // NEW: Trigger playbook instead of inline processing
  const playbookEngine = await import('./playbooks/PlaybookEngine');
  await playbookEngine.executePlaybook('meeting-minutes-to-actions', {
    noteId: result.id,
    projectId: noteData.projectId,
    content: noteData.content,
    source: 'toolExecutor',
  });
}
```

#### 2.3 Approval UI Component

**New File:** `src/renderer/components/playbook/ApprovalModal.tsx`

```typescript
interface ApprovalModalProps {
  step: PlaybookStep;
  context: PlaybookContext;
  data: any; // Extracted data to review
  onApprove: (modifiedData?: any) => void;
  onReject: () => void;
  onCancel: () => void;
}
```

Shows:

- Extracted action items as checkable list
- Ability to edit owner/deadline before approval
- "Approve All" / "Approve Individual" / "Reject" buttons

### Deliverables

| File                                                  | Purpose                   |
| ----------------------------------------------------- | ------------------------- |
| `src/renderer/lib/playbooks/meetingMinutes.ts`        | Playbook definition       |
| `src/renderer/components/playbook/ApprovalModal.tsx`  | Approval UI               |
| `src/renderer/components/playbook/ActionItemCard.tsx` | Display extracted actions |

---

## Phase 3: CatchUp Proactive Playbooks (Core Value)

**Duration:** 5-6 days  
**Priority:** HIGH (core value proposition)  
**Risk:** Medium  
**Dependencies:** Phase 1 + Phase 2 complete

### Objectives

1. Create CatchUp-triggered playbooks
2. Build action card UI
3. Integrate with existing CatchUp page
4. Implement overdue item detection

### Implementation Details

#### 3.1 Playbook Definitions

##### 3.1.1 Overdue Chase Playbook

**New File:** `src/renderer/lib/playbooks/overdueChase.ts`

```typescript
export const overdueChasePlaybook: Playbook = {
  id: 'overdue-chase',
  name: 'Overdue Item Chase',
  description: 'Surface overdue RFIs, submittals, and change orders with draft follow-up actions',
  category: 'catchup',
  trigger: {
    type: 'threshold',
    config: {
      field: 'daysOverdue',
      operator: 'gt',
      value: 14,
    },
  },
  steps: [
    {
      id: 'scan-overdue',
      name: 'Scan for overdue items',
      type: 'tool_call',
      config: {
        toolName: 'search_notes', // Query notes for overdue keywords
        toolArgs: { query: 'overdue pending' },
      },
      requiresApproval: false,
    },
    {
      id: 'rank-priority',
      name: 'Rank items by priority',
      type: 'ai_analysis',
      config: {
        systemPrompt: `Rank these overdue items by:
1. Days overdue (descending)
2. Financial impact
3. Downstream dependencies

Return JSON: { items: [{ id, type, title, daysOverdue, priority, suggestedAction }] }`,
      },
      requiresApproval: false,
    },
    {
      id: 'draft-actions',
      name: 'Draft chase actions',
      type: 'ai_analysis',
      config: {
        systemPrompt: `For each item, draft a brief follow-up action.
Return JSON: { items: [{ id, draftEmail: string, quickAction: string }] }`,
      },
      requiresApproval: true, // PAUSES - user reviews drafts
    },
    {
      id: 'execute-actions',
      name: 'Execute approved actions',
      type: 'tool_call',
      config: {
        toolName: 'update_task', // or create_note, send notification
        toolArgs: {},
      },
      requiresApproval: false,
    },
  ],
  enabled: true,
};
```

##### 3.1.2 Submittal Status Playbook

**New File:** `src/renderer/lib/playbooks/submittalChase.ts`

```typescript
export const submittalChasePlaybook: Playbook = {
  id: 'submittal-chase',
  name: 'Submittal Status Check',
  description: 'Check submittals with no response and draft follow-up',
  category: 'submittal',
  trigger: {
    type: 'scheduled',
    config: {
      schedule: '0 8 * * 1-5', // Weekdays 8am
    },
  },
  steps: [
    {
      /* similar structure */
    },
  ],
  enabled: true,
};
```

##### 3.1.3 RFI Workflow Playbook

**New File:** `src/renderer/lib/playbooks/rfiWorkflow.ts`

```typescript
export const rfiWorkflowPlaybook: Playbook = {
  id: 'rfi-workflow',
  name: 'RFI Management',
  description: 'Track RFI from creation through response and close-out',
  category: 'rfi',
  trigger: {
    type: 'manual',
    config: {},
  },
  steps: [
    {
      id: 'create-rfi',
      name: 'Create RFI from input',
      type: 'ai_analysis',
      config: {
        systemPrompt: `Parse RFI input and structure:
{ number, subject, question, specReference, dueDate, priority, sentTo }`,
      },
      requiresApproval: true,
    },
    {
      id: 'log-rfi',
      name: 'Log RFI to project',
      type: 'tool_call',
      config: {
        toolName: 'create_note', // or dedicated RFI tool
        toolArgs: {},
      },
      requiresApproval: false,
    },
    {
      id: 'set-chase',
      name: 'Set follow-up reminder',
      type: 'tool_call',
      config: {
        toolName: 'create_event', // Reminder event
        toolArgs: {},
      },
      requiresApproval: false,
    },
  ],
  enabled: true,
};
```

#### 3.2 CatchUp Page Integration

**Modification:** `src/renderer/pages/CatchUp.tsx`

Add action cards section that displays triggered playbooks:

```typescript
// New state in CatchUp component
const [playbookActions, setPlaybookActions] = useState<PlaybookAction[]>([]);

// Load playbooks on mount
useEffect(() => {
  const engine = getPlaybookEngine();
  const actions = engine.getTriggeredActions();
  setPlaybookActions(actions);
}, []);

// Render action cards (new section)
{playbookActions.length > 0 && (
  <PlaybookActionSection
    actions={playbookActions}
    onApprove={handleApproveAction}
    onDismiss={handleDismissAction}
  />
)}
```

#### 3.3 Action Card Component

**New File:** `src/renderer/components/playbook/PlaybookActionCard.tsx`

```typescript
interface PlaybookActionCardProps {
  action: PlaybookAction;
  onApprove: (actionId: string) => void;
  onViewDetails: (actionId: string) => void;
  onDismiss: (actionId: string) => void;
}
```

UI:

- Priority badge (red/amber/green)
- Title and description
- "Chase" / "View" / "Dismiss" buttons
- Expand to see full draft action

### Deliverables

| File                                                         | Purpose                     |
| ------------------------------------------------------------ | --------------------------- |
| `src/renderer/lib/playbooks/overdueChase.ts`                 | Overdue chase playbook      |
| `src/renderer/lib/playbooks/submittalChase.ts`               | Submittal tracking playbook |
| `src/renderer/lib/playbooks/rfiWorkflow.ts`                  | RFI management playbook     |
| `src/renderer/components/playbook/PlaybookActionCard.tsx`    | Action card UI              |
| `src/renderer/components/playbook/PlaybookActionSection.tsx` | Action cards container      |

---

## Phase 4: Telegram/ZeroClaw Integration (Multi-Platform)

**Duration:** 4-5 days  
**Priority:** MEDIUM (enhancement, not core)  
**Risk:** Medium  
**Dependencies:** Phase 1-3 complete

### Objectives

1. Enable playbook execution via Telegram
2. Add inline keyboard support for approvals
3. Handle 24-hour window limitations
4. Map Telegram interactions to playbook flow

### Implementation Details

#### 4.1 Telegram Bot Enhancements

**Modification:** `src-tauri/src/telegram_bot.rs`

##### 4.1.1 Add Callback Query Support

```rust
// Change line 337 - allow callback queries
("allowed_updates", r#"["message", "callback_query"]"#.to_string()),
```

Add callback handler:

```rust
fn handle_callback_query(callback: &CallbackQuery) -> Result<(), Box<dyn Error>> {
    let data = &callback.data;

    match data {
        Some("approve") => {
            // Resume playbook execution
            handle_playbook_approval(&callback.message, &callback.from)
        }
        Some("reject") => {
            // Cancel step
            handle_playbook_rejection(&callback.message, &callback.from)
        }
        Some("view") => {
            // Show details
            show_action_details(&callback.message, &callback.from)
        }
        _ => {}
    }

    answer_callback_query(callback.id, "")?;
    Ok(())
}
```

##### 4.1.2 Add Inline Keyboard Support

```rust
fn send_playbook_action(chat_id: i64, action: &PlaybookAction) -> Result<(), Box<dyn Error>> {
    let keyboard = InlineKeyboardMarkup {
        inline_keyboard: vec![
            vec![
                InlineKeyboardButton {
                    text: "Chase".to_string(),
                    callback_data: format!("approve:{}", action.id),
                    ..Default::default()
                },
                InlineKeyboardButton {
                    text: "View".to_string(),
                    callback_data: format!("view:{}", action.id),
                    ..Default::default()
                },
                InlineKeyboardButton {
                    text: "Dismiss".to_string(),
                    callback_data: format!("reject:{}", action.id),
                    ..Default::default()
                },
            ]
        ]
    };

    send_message_with_keyboard(chat_id, &action.summary, keyboard)
}
```

#### 4.2 Add Playbook Commands

**New Command Handlers in telegram_bot.rs:**

```rust
// /catchup - Run CatchUp playbooks
fn handle_catchup_command(chat_id: i64) -> Result<(), Box<dyn Error>> {
    let playbook_engine = get_playbook_engine();
    let actions = playbook_engine.get_triggered_actions();

    for action in actions {
        send_playbook_action(chat_id, &action)?;
    }
    Ok(())
}

// /playbooks - List available playbooks
fn handle_playbooks_command(chat_id: i64) -> Result<(), Box<dyn Error>> {
    let playbooks = get_playbook_engine().list_playbooks();
    let message = playbooks.iter()
        .map(|p| format!("• {} - {}", p.name, p.description))
        .collect::<Vec<_>>()
        .join("\n");

    send_message(chat_id, &message)
}

// /run <playbook-id> - Run specific playbook
fn handle_run_command(chat_id: i64, playbook_id: &str) -> Result<(), Box<dyn Error>> {
    let playbook_engine = get_playbook_engine();
    playbook_engine.execute_playbook(playbook_id, ChatContext { chat_id })
}
```

#### 4.3 24-Hour Window Handling

**New Pattern: Opt-in Reminders**

Instead of proactive push (which fails after 24h), use:

```
User: /remindme "chase RFI" in 3 days
→ Bot: "Reminder set. (Note: You'll need to message me within 24h for it to deliver)"
→ Store reminder in DB with scheduled time
→ At trigger time: check if user messaged recently → send if yes, skip if no
```

**Implementation:** `src-tauri/src/reminders.rs`

```rust
struct Reminder {
    user_id: i64,
    playbook_id: String,
    scheduled_at: DateTime,
    message: String,
}

async fn check_pending_reminders(app: &AppHandle) {
    let due = get_due_reminders().await;
    for reminder in due {
        if has_user_messaged_recently(reminder.user_id, 24 * 3600) {
            send_reminder(&reminder).await;
        }
    }
}
```

#### 4.4 Telegram Playbook Adaptor

**New File:** `src/renderer/lib/playbooks/telegramAdapter.ts`

```typescript
class TelegramPlaybookAdapter {
  // Convert playbook output to Telegram format
  formatActionCard(action: PlaybookAction): TelegramMessage {
    return {
      text: this.formatText(action),
      keyboard: this.formatKeyboard(action),
    };
  }

  // Parse callback to playbook command
  parseCallback(callbackData: string): PlaybookCommand {
    const [cmd, actionId] = callbackData.split(':');
    return { command: cmd, actionId };
  }
}
```

### Deliverables

| File                                            | Purpose                       |
| ----------------------------------------------- | ----------------------------- |
| `src-tauri/src/telegram_bot.rs` (modifications) | Callback + keyboard support   |
| `src-tauri/src/reminders.rs`                    | 24h-compliant reminder system |
| `src/renderer/lib/playbooks/telegramAdapter.ts` | Format playbook → Telegram    |

---

## Phase 5: Project Templates & Domain Workflows (Optional)

**Duration:** 3-4 days  
**Priority:** MEDIUM (enhancement)  
**Risk:** Low  
**Dependencies:** Phase 1 complete

### Objectives

1. Create project kickoff playbook
2. Build weekly owner report playbook
3. Add submittal schedule generation

### Implementation Details

#### 5.1 Project Kickoff Playbook

**New File:** `src/renderer/lib/playbooks/projectKickoff.ts`

```typescript
export const projectKickoffPlaybook: Playbook = {
  id: 'project-kickoff',
  name: 'Project Kickoff',
  description: 'Set up new construction project with standard structure',
  category: 'project',
  trigger: {
    type: 'event',
    config: {
      event: 'project:created',
    },
  },
  steps: [
    {
      id: 'analyze-type',
      name: 'Analyze project type',
      type: 'ai_analysis',
      config: {
        systemPrompt: `Based on project type ({projectType}), suggest standard structure:
- Common submittal categories
- Typical RFI categories
- Standard task templates`,
      },
      requiresApproval: true,
    },
    {
      id: 'create-submittal-log',
      name: 'Create submittal tracking note',
      type: 'tool_call',
      config: { toolName: 'create_note' },
      requiresApproval: false,
    },
    {
      id: 'create-rfi-log',
      name: 'Create RFI log note',
      type: 'tool_call',
      config: { toolName: 'create_note' },
      requiresApproval: false,
    },
    {
      id: 'create-tasks',
      name: 'Create initial task templates',
      type: 'tool_call',
      config: { toolName: 'create_task' },
      requiresApproval: true,
    },
  ],
  enabled: true,
};
```

#### 5.2 Weekly Owner Report Playbook

**New File:** `src/renderer/lib/playbooks/weeklyOwnerReport.ts`

```typescript
export const weeklyOwnerReportPlaybook: Playbook = {
  id: 'weekly-owner-report',
  name: 'Weekly Owner Report',
  description: 'Generate weekly status report for project owner',
  category: 'weekly',
  trigger: {
    type: 'scheduled',
    config: {
      schedule: '0 8 * * 1', // Every Monday 8am
    },
  },
  steps: [
    {
      id: 'gather-status',
      name: 'Gather project status',
      type: 'tool_call',
      config: {
        toolName: 'summarize_project',
        toolArgs: { projectId: '{projectId}' },
      },
      requiresApproval: false,
    },
    {
      id: 'format-report',
      name: 'Format report',
      type: 'ai_analysis',
      config: {
        systemPrompt: `Format as professional weekly report with:
- Executive summary
- Completed items this week
- Upcoming items next week
- Issues/risks requiring attention
- Decision needed`,
      },
      requiresApproval: true,
    },
    {
      id: 'generate-document',
      name: 'Generate PDF/HTML document',
      type: 'tool_call',
      config: {
        toolName: 'generate_document',
        toolArgs: {},
      },
      requiresApproval: false,
    },
  ],
  enabled: true,
};
```

---

## Architecture Diagram

```
┌─────────────────────────────────────────────────────────────────────┐
│                        USER INTERFACES                               │
├─────────────────────────────────────────────────────────────────────┤
│  Web App (CatchUp)          │  Telegram Bot                         │
│  ─────────────────         │  ─────────────                         │
│  • PlaybookActionCard      │  • /catchup → action cards             │
│  • ApprovalModal          │  • Inline keyboard buttons              │
│  • Action Cards Section   │  • /run <playbook>                     │
└─────────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────┐
│                     PLAYBOOK ENGINE LAYER                            │
├─────────────────────────────────────────────────────────────────────┤
│  PlaybookEngine.ts                                                   │
│  ─────────────────                                                   │
│  • registerPlaybook()                                                │
│  • executePlaybook() → steps → approval                              │
│  • trigger evaluation (event/scheduled/manual)                     │
│  • execution state management                                       │
└─────────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────┐
│                     MODEL ROUTING LAYER                              │
├─────────────────────────────────────────────────────────────────────┤
│  modelRouter.ts                                                      │
│  ─────────────                                                      │
│  Route by AI mode:                                                   │
│  ┌─────────┬──────────────┬─────────────┐                           │
│  │ Mode    │ Light Task   │ Heavy Task  │                           │
│  ├─────────┼──────────────┼─────────────┤                           │
│  │ ollama  │ Ollama only  │ Ollama only │                           │
│  │ hybrid  │ Ollama       │ Cloud       │                           │
│  │ cloud   │ Cloud only   │ Cloud only  │                           │
│  └─────────┴──────────────┴─────────────┘                           │
└─────────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────┐
│                     EXISTING INFRASTRUCTURE                          │
├─────────────────────────────────────────────────────────────────────┤
│  ToolExecutor.ts     │  ollamaService.ts  │  eventBus.ts            │
│  ───────────────     │  ───────────────   │  ──────────              │
│  • create_task      │  • executeChat      │  • emit()               │
│  • create_note     │  • streamChat       │  • on()                 │
│  • create_event    │  • generateEmbed    │  • triggers             │
│  • update_*        │  • cloudProvider    │                         │
└─────────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────┐
│                     BACKEND (Tauri/Rust)                             │
├─────────────────────────────────────────────────────────────────────┤
│  commands.rs         │  telegram_bot.rs  │  sqlite                 │
│  ──────────         │  ─────────────     │  ──────                 │
│  • task:create     │  • polling         │  • projects             │
│  • note:create    │  • callback query  │  • tasks                │
│  • event:create   │  • inline keyboard │  • notes                │
└─────────────────────────────────────────────────────────────────────┘
```

---

## Implementation Sequence

| Phase                             | Duration | Start When       | Blocks            |
| --------------------------------- | -------- | ---------------- | ----------------- |
| **Phase 1: Engine Core**          | 4-5 days | Now              | All               |
| **Phase 2: Meeting Playbook**     | 2-3 days | Phase 1 complete | None (validation) |
| **Phase 3: CatchUp Playbooks**    | 5-6 days | Phase 2 complete | None              |
| **Phase 4: Telegram Integration** | 4-5 days | Phase 3 complete | None              |
| **Phase 5: Project Templates**    | 3-4 days | Phase 1 complete | None (optional)   |

**Total Duration:** ~18-23 days (4-5 weeks)

---

## Testing Strategy

### Unit Tests

- Playbook schema validation
- Model router logic (all 3 modes)
- Step execution without AI

### Integration Tests

- Meeting playbook end-to-end
- CatchUp trigger → action card flow
- Telegram command → playbook execution

### E2E Tests

- Full playbook: create meeting note → extract actions → approve → tasks created
- Full flow: /catchup → view overdue → chase → task updated

---

## Risk Mitigation

| Risk                        | Mitigation                                                                   |
| --------------------------- | ---------------------------------------------------------------------------- |
| **Breaking existing app**   | All changes additive. No modifications to existing FastPath or tool schemas. |
| **AI mode not respected**   | ModelRouter enforces mode; validated in unit tests                           |
| **Telegram 24h limit**      | 24h-compliant reminder pattern implemented                                   |
| **Infinite loops**          | PlaybookEngine has max step limit (10) and execution timeout                 |
| **Approval never resolved** | Pending approvals stored; user can resolve from web UI                       |

---

## Success Metrics

| Metric                           | Target                          |
| -------------------------------- | ------------------------------- |
| Playbook execution success rate  | > 95%                           |
| Meeting → action items extracted | > 90% accuracy                  |
| CatchUp action cards generated   | > 80% of overdue items surfaced |
| Telegram command response        | < 5 seconds                     |
| No regressions in existing CRUD  | 100%                            |

---

1. **RFI/Submittal data structure:** → **Use Notes** (current approach - notes as RFI/submittal logs, no schema changes needed)

2. **Scheduled trigger frequency:** → **Daily** (8am weekday check - simpler, aligns with morning review workflow)

3. **Meeting note keyword detection:** → Keep current Icelandic keywords + expand to common English patterns

4. **Approval notification:** → **Yes** - toast notification when playbook pauses for approval

---

## Plan Status

**READY FOR IMPLEMENTATION**

This plan is comprehensive, respects the existing architecture, and follows the user's AI mode settings. The phased approach ensures minimal risk and validates each layer before adding complexity.

When ready to begin, start with **Phase 1: Playbook Engine Core**.
