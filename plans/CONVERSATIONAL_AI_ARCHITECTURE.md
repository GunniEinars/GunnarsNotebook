# Ultimate Human-Like Project Management Assistant Architecture

## Executive Summary

**Current State:** The application has sophisticated infrastructure (chat UI, tool executor, agents, RAG) but lacks the critical **Tool Schema** that tells the AI what actions it can perform. The AI can chat but cannot execute actions.

**Target State:** A unified conversational AI assistant that:
1. Understands natural language
2. Maintains conversation context & memory
3. **Knows what tools it has and can use them**
4. Asks clarifying questions when needed
5. Executes actions autonomously (create tasks, projects, notes, events)

**Hardware Constraint:** CPU-only with 32GB RAM - must be optimized for inference speed.

---

## Current Architecture Gap

```
User: "Create a task to fix the login bug"
        ↓
[ChatInterface] ──► [agentController] ──► [ollamaService]
        │                                         │
        │   ❌ MISSING: Tool Schema!              │
        │                                         │
        ▼                                         ▼
  [toolExecutor] ◄── No schema ──► Can't tell AI what it can do
        │
        └──► create_task() ✓ (code exists but never called)
```

**The Problem:** The chat sends messages to Ollama but never tells Ollama what tools are available. Without tool definitions, the AI cannot know it can create tasks, projects, etc.

---

## Solution Architecture

### 1. Tool Schema Definition (NEW)

Define what the AI CAN do in a format Ollama understands:

```typescript
// src/renderer/lib/assistantTools.ts
export const ASSISTANT_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'create_task',
      description: 'Create a new task in a project',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Task title' },
          description: { type: 'string', description: 'Task description' },
          projectId: { type: 'string', description: 'Project ID or name' },
          priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'] },
          dueDate: { type: 'string', description: 'Due date (YYYY-MM-DD or "tomorrow")' }
        },
        required: ['title', 'projectId']
      }
    }
  },
  // ... more tools
];
```

### 2. Updated Chat Flow (MODIFIED)

```
User: "Create a task to fix the login bug"
        │
        ▼
[ChatInterface] 
  │
  ├─► Load TOOL_SCHEMA (what AI can do)
  │
  ├─► Send: system prompt + conversation history + TOOL_SCHEMA
  │
  ▼
[ollamaService.chat()] 
  with tools=ASSISTANT_TOOLS
  │
  ▼
[AI Response] 
  - May include tool_calls: [{ name: 'create_task', args: {...} }]
  │
  ▼
[toolExecutor.execute()] 
  - Executes actual actions
  - Returns result to AI
  │
  ▼
[AI Final Response] 
  - "I've created task 'Fix login bug' in Project X"
```

### 3. System Prompt (NEW)

Create a persona-aware system prompt:

```typescript
const ASSISTANT_SYSTEM_PROMPT = `You are Gunnar's Notebook Assistant, a helpful AI project management assistant.

You have access to tools to help the user:
- Create projects, tasks, notes, events
- Query existing data
- Search knowledge base
- Analyze project status

Guidelines:
1. Ask clarifying questions when user intent is unclear
2. Confirm important actions before executing
3. Be concise but friendly
4. If you need more info, ask
5. Always confirm what you did after executing tools

Current capabilities:
${TOOL_DESCRIPTIONS}
`;
```

---

## Tool Definitions (Phase 1)

### Must-Have Tools

| Tool | Description | Priority |
|------|-------------|----------|
| `create_task` | Create a new task | Critical |
| `list_tasks` | List tasks (by project, status) | Critical |
| `update_task` | Update task status, priority | Critical |
| `create_project` | Create a new project | Critical |
| `list_projects` | List all projects | Critical |
| `create_note` | Create a note in a project | High |
| `search_documents` | Search knowledge base (RAG) | High |
| `get_project_summary` | Get project status overview | High |
| `create_calendar_event` | Create calendar event | Medium |
| `list_events` | List calendar events | Medium |

---

## CPU-Optimized Model Strategy

### Model Selection (32GB RAM, CPU-only)

| Role | Model | Rationale |
|------|-------|------------|
| **Router** | qwen2.5:1.5b | Ultra-fast intent detection (<1s) |
| **Main Assistant** | qwen3:4b | Best balance of speed/quality for CPU |
| **Vision** | qwen3-vl:4b | Image understanding when needed |
| **Embedding** | nomic-embed-text | Semantic search |

### Optimization Techniques

1. **KV Cache Optimization**: Use `num_ctx` = 2048 (not 8192) to reduce memory
2. **Batch Processing**: Group similar requests
3. **Streaming**: Use streaming responses for perceived speed
4. **Quantization**: Models are already Q4_K_M - keep them
5. **Pre-warming**: Load models on app start, keep warm

---

## Implementation Phases

### Phase 1: Core Tool Execution (Week 1)
- [ ] Define `ASSISTANT_TOOLS` schema
- [ ] Create `assistantSystemPrompt`
- [ ] Modify ChatInterface to send tools with request
- [ ] Handle tool_calls in response
- [ ] Test: "Create a task" works end-to-end

### Phase 2: Conversation Memory (Week 2)
- [ ] Implement conversation context window
- [ ] Store conversation history in SQLite
- [ ] Load context on app start
- [ ] Handle multi-turn conversations

### Phase 3: Clarification & Confirmation (Week 3)
- [ ] Implement clarification questions when intent unclear
- [ ] Add confirmation before destructive actions
- [ ] Handle partial information gracefully

### Phase 4: Advanced Reasoning (Week 4)
- [ ] Implement chain-of-thought for complex queries
- [ ] Add multi-step planning
- [ ] Handle dependencies between actions

### Phase 5: Polish & Optimization (Week 5)
- [ ] Optimize for CPU speed
- [ ] Add error handling
- [ ] UX improvements
- [ ] Testing & bug fixes

---

## File Changes Required

### New Files
- `src/renderer/lib/assistantTools.ts` - Tool schema definitions
- `src/renderer/lib/assistantService.ts` - Main assistant orchestration
- `src/renderer/lib/conversationStore.ts` - Zustand store for conversation

### Modified Files
- `src/renderer/components/ai/ChatInterface.tsx` - Add tool sending
- `src/renderer/lib/ollamaService.ts` - Add tool support to chat
- `src/renderer/lib/toolExecutor.ts` - Ensure all tools have schema

---

## Expected Results

After Phase 1:
- User can say: "Create a task to fix the login bug in Project X by Friday"
- AI will: Parse intent → Extract parameters → Call create_task → Return confirmation
- User sees: "✅ Created task 'Fix login bug' in Project X, due Friday"

The assistant becomes a true **human-like collaborator** that can understand, reason, and act.

---

## Risk Mitigation

| Risk | Mitigation |
|------|------------|
| CPU too slow | Use qwen3:4b (optimized for CPU), limit context size |
| AI doesn't use tools | Improve system prompt, add examples |
| Tool execution fails | Add error handling, user-friendly messages |
| Context gets too long | Implement sliding window, summarize old messages |
